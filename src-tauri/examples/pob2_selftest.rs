//! Release-profile self-test for the embedded PoB2 engine.
//!
//! `cargo test` runs the debug profile. The shipped binary is built with the release profile
//! (size optimisation, LTO, one codegen unit), so this example boots the same engine there and
//! walks the failure paths: Lua errors, a runaway script, an oversized build, and running out of
//! memory. Run `cargo run --release --example pob2_selftest`.
//! Pass `--bench` to print timings for each JIT and hook combination instead.

use poe2helper_lib::pob2_bridge::engine::{Engine, EngineOptions};
use poe2helper_lib::pob2_bridge::vm::VmConfig;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const FIXTURE: &str = include_str!("../../tests/fixtures/pob2/witch-infernalist-fireball.xml");

fn rss_kb() -> Option<u64> {
    #[cfg(unix)]
    {
        let out = std::process::Command::new("ps")
            .args(["-o", "rss=", "-p", &std::process::id().to_string()])
            .output()
            .ok()?;
        String::from_utf8_lossy(&out.stdout).trim().parse().ok()
    }
    #[cfg(not(unix))]
    {
        None
    }
}

fn rss_text() -> String {
    rss_kb().map_or("n/a".to_string(), |kb| format!("{} MiB", kb / 1024))
}

fn call(engine: &Engine, method: &str, args: Value) -> Result<Value, String> {
    let fut = engine.call_internal(method.to_string(), args.to_string());
    let reply = Engine::block_on(fut)??;
    serde_json::from_str(&reply).map_err(|e| format!("reply is not JSON: {e}"))
}

fn ok_result(v: Value) -> Result<Value, String> {
    if v["ok"] == json!(true) {
        Ok(v["result"].clone())
    } else {
        Err(format!("ok:false {}", v["error"]))
    }
}

struct Report {
    failed: bool,
}

impl Report {
    fn step(&mut self, name: &str, r: Result<String, String>) {
        match r {
            Ok(detail) => println!("PASS {name}: {detail}"),
            Err(e) => {
                self.failed = true;
                println!("FAIL {name}: {e}");
            }
        }
    }
}

fn selftest() -> bool {
    let opts = EngineOptions {
        call_deadline: Duration::from_secs(2),
        watchdog_grace: Duration::from_secs(2),
        vm: VmConfig {
            test_methods: true,
            ..VmConfig::default()
        },
        ..EngineOptions::default()
    };
    let engine = Engine::new(opts);
    let mut rep = Report { failed: false };
    println!("rss before boot: {}", rss_text());
    let t = Instant::now();
    rep.step(
        "boot",
        call(&engine, "status", json!({}))
            .and_then(ok_result)
            .map(|_| {
                format!(
                    "{} ms, status booted={}, rss {}",
                    t.elapsed().as_millis(),
                    engine.status().booted,
                    rss_text()
                )
            }),
    );

    rep.step(
        "sandbox probe",
        call(&engine, "_sandboxProbe", json!({}))
            .and_then(ok_result)
            .and_then(|p| {
                let mut bad = Vec::new();
                for (k, v) in p.as_object().ok_or("probe is not an object")? {
                    if k != "globals" && v != &json!(true) {
                        bad.push(k.clone());
                    }
                }
                if bad.is_empty() {
                    Ok("all flags true".to_string())
                } else {
                    Err(format!("flags not true: {bad:?}"))
                }
            }),
    );

    let t = Instant::now();
    rep.step(
        "loadBuild and outputs",
        call(&engine, "loadBuild", json!({ "xml": FIXTURE }))
            .and_then(ok_result)
            .and_then(|_| {
                let load = t.elapsed().as_millis();
                let t2 = Instant::now();
                let out = ok_result(call(&engine, "outputs", json!({}))?)?;
                let p = &out["player"];
                Ok(format!(
                    "Life {} TotalDPS {} (loadBuild {load} ms, outputs {} ms, rss {})",
                    p["Life"],
                    p["TotalDPS"],
                    t2.elapsed().as_millis(),
                    rss_text()
                ))
            }),
    );

    rep.step(
        "unknown method",
        call(&engine, "noSuchMethod", json!({})).and_then(|v| {
            if v["ok"] == json!(false) {
                Ok(format!("clean error: {}", v["error"]))
            } else {
                Err("expected ok:false".into())
            }
        }),
    );

    rep.step(
        "malformed xml then recover",
        call(
            &engine,
            "loadBuild",
            json!({ "xml": "<PathOfBuilding2><Build" }),
        )
        .and_then(|v| {
            if v["ok"] == json!(false) {
                Ok(())
            } else {
                Err("malformed xml was accepted".to_string())
            }
        })
        .and_then(|_| call(&engine, "loadBuild", json!({ "xml": FIXTURE })).and_then(ok_result))
        .map(|_| "second load ok".to_string()),
    );

    rep.step(
        "lua error from a host callback path",
        call(&engine, "_requireMissing", json!({}))
            .and_then(|v| {
                if v["ok"] == json!(false) {
                    Ok(format!("survived: {}", v["error"]))
                } else {
                    Err("expected ok:false".into())
                }
            })
            .and_then(|m| {
                call(&engine, "_readBad", json!({}))
                    .and_then(ok_result)
                    .map(|r| format!("{m}; __wl_read on bad input returns {r}"))
            }),
    );

    let t = Instant::now();
    rep.step(
        "timeout, error-catching loop (watchdog)",
        match call(&engine, "_spinForever", json!({})) {
            Err(e) => Ok(format!("{e} after {} ms", t.elapsed().as_millis())),
            Ok(v) => Err(format!("expected a timeout, got {v}")),
        },
    );
    rep.step(
        "next call after watchdog",
        call(&engine, "loadBuild", json!({ "xml": FIXTURE }))
            .and_then(ok_result)
            .map(|_| format!("fresh VM ok, status booted={}", engine.status().booted)),
    );
    let t = Instant::now();
    rep.step(
        "timeout, plain loop (instruction hook)",
        match call(&engine, "_spinPlain", json!({})) {
            Err(e) => Ok(format!("{e} after {} ms", t.elapsed().as_millis())),
            Ok(v) if v["ok"] == json!(false) => Ok(format!(
                "VM stopped the loop: {} after {} ms",
                v["error"],
                t.elapsed().as_millis()
            )),
            Ok(v) => Err(format!("expected a timeout, got {v}")),
        },
    );
    rep.step(
        "next call after plain timeout",
        call(&engine, "status", json!({}))
            .and_then(ok_result)
            .map(|_| "ok".to_string()),
    );

    // A pasted code can repeat a tree spec hundreds of times. PoB2 would expand each one.
    let specs = "<Spec treeVersion=\"0_5\" nodes=\"\"/>".repeat(400);
    let huge = format!(
        "<PathOfBuilding2><Build level=\"1\"/><Tree activeSpec=\"1\">{specs}</Tree></PathOfBuilding2>"
    );
    rep.step(
        "build with 400 tree specs is refused",
        call(&engine, "loadBuild", json!({ "xml": huge })).and_then(|v| {
            if v["ok"] == json!(false) {
                Ok(format!("refused: {}", v["error"]))
            } else {
                Err("the oversized build was loaded".into())
            }
        }),
    );

    let small = Engine::new(EngineOptions {
        vm: VmConfig {
            test_methods: true,
            memory_limit: Some(640 << 20),
            ..VmConfig::default()
        },
        ..EngineOptions::default()
    });
    rep.step(
        "out of memory, then the next calls work",
        call(&small, "loadBuild", json!({ "xml": FIXTURE }))
            .and_then(ok_result)
            .and_then(|_| match call(&small, "_eatMemory", json!({})) {
                Ok(v) if v["ok"] == json!(false) => Ok(format!("lua error: {}", v["error"])),
                Ok(v) => Err(format!("expected an error, got {v}")),
                Err(e) => Ok(format!("host error: {e}")),
            })
            .and_then(|m| {
                call(&small, "loadBuild", json!({ "xml": FIXTURE }))
                    .and_then(ok_result)
                    .and_then(|_| call(&small, "outputs", json!({})).and_then(ok_result))
                    .map(|out| {
                        format!(
                            "{m}; reload ok, Life {}, live VMs {}, rss {}",
                            out["player"]["Life"],
                            small.live_vms(),
                            rss_text()
                        )
                    })
            }),
    );
    !rep.failed
}

fn bench() {
    for (label, jit, hook) in [
        ("jit on, no hook", true, None),
        ("jit off, no hook", false, None),
        ("jit off, hook 100000", false, Some(100_000)),
        ("jit off, hook 10000", false, Some(10_000)),
    ] {
        if hook.is_some() && !cfg!(panic = "unwind") {
            println!("{label:24} skipped: this profile does not unwind, so the hook is off");
            continue;
        }
        let engine = Engine::new(EngineOptions {
            vm: VmConfig {
                jit,
                hook_interval: hook,
                ..VmConfig::default()
            },
            ..EngineOptions::default()
        });
        let mut line = format!("{label:24}");
        for (name, method, args) in [
            ("boot+status", "status", json!({})),
            ("loadBuild", "loadBuild", json!({ "xml": FIXTURE })),
            ("outputs", "outputs", json!({})),
        ] {
            let t = Instant::now();
            let r = call(&engine, method, args);
            line.push_str(&format!(
                " {name} {} ms{}",
                t.elapsed().as_millis(),
                if r.is_ok() { "" } else { " ERR" }
            ));
        }
        let t = Instant::now();
        for _ in 0..10 {
            let _ = call(&engine, "loadBuild", json!({ "xml": FIXTURE }));
        }
        line.push_str(&format!(" 10x loadBuild {} ms", t.elapsed().as_millis()));
        println!("{line}");
    }
}

fn main() {
    if std::env::args().any(|a| a == "--bench") {
        bench();
        return;
    }
    let ok = selftest();
    println!("rss at end: {}", rss_text());
    if ok {
        println!("pob2 selftest: all steps passed");
    } else {
        println!("pob2 selftest: FAILED");
        std::process::exit(1);
    }
}
