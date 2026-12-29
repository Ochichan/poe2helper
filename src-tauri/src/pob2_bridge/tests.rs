use super::bundle::{self, Bundle};
use super::engine::{Engine, EngineOptions, MAX_ARGS_BYTES, MAX_LIVE_VMS};
use super::vm::{Deadline, Vm, VmConfig, MAX_REPLY_BYTES};
use super::POB2_METHODS;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::Duration;

/// Every global name in the sandboxed VM after boot. A new global shows up as a diff here.
const GLOBALS_SNAPSHOT: &[&str] = &[
    "AND64",
    "APP_NAME",
    "AbortSubScript",
    "ConClear",
    "ConExecute",
    "ConPrintTable",
    "ConPrintf",
    "Copy",
    "Deflate",
    "DrawImage",
    "DrawImageQuad",
    "DrawString",
    "DrawStringCursorIndex",
    "DrawStringWidth",
    "Exit",
    "GetAsyncCount",
    "GetCallback",
    "GetCloudProvider",
    "GetCursorPos",
    "GetDPIScaleOverridePercent",
    "GetDrawColor",
    "GetDrawLayer",
    "GetRuntimePath",
    "GetScreenScale",
    "GetScreenSize",
    "GetScriptPath",
    "GetTime",
    "GetUserPath",
    "GetVirtualScreenSize",
    "GetWorkDir",
    "GlobalCache",
    "GlobalGemAssignments",
    "HashStats",
    "HexToChar",
    "ImportBuild",
    "Inflate",
    "IsKeyDown",
    "IsSubScriptRunning",
    "KeywordFlag",
    "LaunchSubScript",
    "LoadModule",
    "MakeDir",
    "MatchKeywordFlags",
    "ModFlag",
    "NOT64",
    "NewArtHandle",
    "NewFileSearch",
    "NewImageHandle",
    "OR64",
    "OpenURL",
    "PCall",
    "PLoadModule",
    "Paste",
    "RemoveDir",
    "RenderInit",
    "Restart",
    "SetBlendMode",
    "SetCallback",
    "SetClearColor",
    "SetCursorPos",
    "SetDPIScaleOverridePercent",
    "SetDrawColor",
    "SetDrawLayer",
    "SetForeground",
    "SetMainObject",
    "SetProfiling",
    "SetViewport",
    "SetWindowTitle",
    "SetWorkDir",
    "ShowCursor",
    "SkillType",
    "SkillTypeName",
    "SpawnProcess",
    "StripEscapes",
    "TakeScreenshot",
    "Texture",
    "UrlDecode",
    "XOR64",
    "_G",
    "_VERSION",
    "__callbackTable__",
    "__mainObject__",
    "__wl_log",
    "__wl_pin_commit",
    "__wl_read",
    "alwaysPositiveRound",
    "applyDDSCoords",
    "arg",
    "assert",
    "baseWeaponSlotName",
    "bit",
    "build",
    "buildSites",
    "bytesToFloat",
    "bytesToInt",
    "bytesToUInt",
    "bytesToULong",
    "bytesToUShort",
    "cacheData",
    "cacheSkillUUID",
    "calcLib",
    "calcSkillCooldown",
    "calcSkillDuration",
    "ceilSymmetric",
    "ceil_b",
    "codePointToUTF16",
    "codePointToUTF8",
    "collectgarbage",
    "colorCodeToMarkupColour",
    "colorCodes",
    "common",
    "convertUTF16to8",
    "convertUTF8to16",
    "copyFile",
    "copyTable",
    "copyTableSafe",
    "coroutine",
    "curseSlots",
    "data",
    "debug",
    "defaultColorCodes",
    "defaultTreeVersion",
    "dofile",
    "error",
    "escapeGGGString",
    "floor",
    "floorSymmetric",
    "floor_b",
    "formatCalcStr",
    "formatCalcVal",
    "formatNumSep",
    "formatPercent",
    "formatRound",
    "formatSec",
    "gcinfo",
    "getFormatNumSep",
    "getFormatPercent",
    "getFormatRound",
    "getFormatSec",
    "getHashFromString",
    "getmetatable",
    "hexToRGB",
    "intToBytes",
    "io",
    "ipairs",
    "isMouseInRegion",
    "isValueInArray",
    "isValueInArrayPred",
    "isValueInTable",
    "itemLib",
    "jit",
    "jsonToLua",
    "latestTreeVersion",
    "launch",
    "legacyTargetVersion",
    "liveTargetVersion",
    "load",
    "loadBuildFromJSON",
    "loadBuildFromXML",
    "loadfile",
    "loadstring",
    "main",
    "math",
    "mergeDB",
    "modLib",
    "murmurHash2",
    "naturalSortCompare",
    "new",
    "newBuild",
    "newClass",
    "next",
    "os",
    "package",
    "pairs",
    "pairsSortByKey",
    "pairsYield",
    "pcall",
    "prerequire",
    "prettyPrintTable",
    "print",
    "profiling",
    "rawequal",
    "rawget",
    "rawset",
    "require",
    "rev1kSep",
    "round",
    "roundSymmetric",
    "runCallback",
    "sanitiseText",
    "select",
    "setmetatable",
    "specCopy",
    "strHex64",
    "string",
    "supportEnabled",
    "table",
    "tableConcat",
    "tableDeepEquals",
    "tonumber",
    "tostring",
    "treeVersionList",
    "treeVersions",
    "triangular",
    "type",
    "unpack",
    "updateColorCode",
    "urlDecode",
    "urlEncode",
    "weaponSetSlotName",
    "wipeEnv",
    "wipeGlobalCache",
    "wipeTable",
    "wl",
    "writeLuaTable",
    "xpcall",
    "zip",
];

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("tests")
        .join("fixtures")
        .join("pob2")
}

fn test_vm_config() -> VmConfig {
    VmConfig {
        test_methods: true,
        ..VmConfig::default()
    }
}

fn shared_engine() -> &'static Engine {
    static ENGINE: OnceLock<Engine> = OnceLock::new();
    ENGINE.get_or_init(|| {
        Engine::new(EngineOptions {
            vm: test_vm_config(),
            ..EngineOptions::default()
        })
    })
}

/// Serializes tests that load builds onto `shared_engine` so parallel `cargo test` threads do
/// not overwrite each other's loaded build between `loadBuild` and `outputs`/`exportXml`.
fn shared_engine_guard() -> (&'static Engine, MutexGuard<'static, ()>) {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    let guard = LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    (shared_engine(), guard)
}

fn internal(engine: &Engine, method: &str, args: Value) -> Result<Value, String> {
    let reply = Engine::block_on(engine.call_internal(method.to_string(), args.to_string()))??;
    serde_json::from_str(&reply).map_err(|e| e.to_string())
}

fn ok_result(v: Value) -> Value {
    assert_eq!(v["ok"], json!(true), "call failed: {v}");
    v["result"].clone()
}

#[test]
fn bundle_parses_and_matches_pin() {
    let pin = bundle::pin().expect("PIN.json parses");
    let b = bundle::shared().expect("bundle loads and both hashes match");
    assert_eq!(b.len(), pin.files);
    assert_eq!(b.data_bytes() as u64, pin.raw_bytes);
    assert_eq!(pin.calculation.tree_version, "1_0");
    assert!(pin.calculation.game_patch.is_none());
    assert_eq!(pin.calculation.coverage, "pob2-generated-data-at-commit");
    assert!(b.get("src/Modules/Common.lua").is_some());
    let mut bad = pin.clone();
    bad.container_sha256 = "0".repeat(64);
    assert!(Bundle::from_gzip(bundle::BUNDLE_GZ, bad).is_err());
    let mut bad = pin;
    bad.bundle_sha256 = "0".repeat(64);
    assert!(Bundle::from_gzip(bundle::BUNDLE_GZ, bad).is_err());
}

#[test]
fn bundle_read_rejects_unsafe_paths() {
    let b = bundle::shared().expect("bundle loads");
    assert!(b.read("src/Modules/Common.lua").is_some());
    assert!(b.read("./src//Modules/./Common.lua").is_some());
    assert!(b.read("../src/Modules/Common.lua").is_none());
    assert!(b.read("src/../src/Modules/Common.lua").is_none());
    assert!(b.read("/src/Modules/Common.lua").is_none());
    assert!(b.read("src\\Modules\\Common.lua").is_none());
    assert!(b.read("").is_none());
    assert!(b.read("src/Modules/Missing.lua").is_none());
}

#[test]
fn vm_boots_and_method_list_matches_lua() {
    let d = Arc::new(Deadline::new());
    let vm =
        Vm::boot(bundle::shared().expect("bundle"), &VmConfig::default(), d).expect("vm boots");
    let all = vm.method_names().expect("method names");
    // The sandbox probe is the only private method a production VM carries.
    let private: Vec<&String> = all.iter().filter(|n| n.starts_with('_')).collect();
    assert_eq!(private, vec!["_sandboxProbe"], "unexpected private methods");
    let mut lua_methods: Vec<String> = all.into_iter().filter(|n| !n.starts_with('_')).collect();
    lua_methods.sort();
    let mut listed: Vec<String> = POB2_METHODS.iter().map(|s| s.to_string()).collect();
    listed.sort();
    assert_eq!(listed, lua_methods);
    // build.rs embeds every file in pob2/wl. A stray file would ship, so the set is pinned here.
    let modules: Vec<&str> = bundle::WL_MODULES.iter().map(|(name, _)| *name).collect();
    assert_eq!(
        modules,
        vec![
            "calcs.lua",
            "core.lua",
            "import_character.lua",
            "items.lua",
            "optimize.lua",
            "power.lua",
            "timeless.lua",
        ]
    );
}

#[test]
fn pinned_chill_scales_enemy_action_speed_once_and_halves_slow_on_pinnacle_bosses() {
    let vm = Vm::boot(
        bundle::shared().expect("bundle"),
        &VmConfig::default(),
        Arc::new(Deadline::new()),
    )
    .expect("vm boots");
    let measured = vm
        .eval_for_test(
            r#"
            wl.methods.newBuild()
            local b = wl.build()
            local speeds = {}
            for _, boss in ipairs({"None", "Pinnacle"}) do
                b.configTab.input.conditionEnemyChilled = true
                b.configTab.input.enemyIsBoss = boss
                b.configTab:BuildModList()
                wl.recalc()
                speeds[boss] = {
                    chill = b.calcsTab.mainOutput.CurrentChill,
                    speed = b.calcsTab.calcs.actionSpeedMod(b.calcsTab.mainEnv.player.enemy)
                }
            end
            return wl.json.encode(speeds)
            "#,
        )
        .expect("calculate enemy action speeds");
    let result: Value = serde_json::from_str(&measured).expect("JSON result");
    assert_eq!(result["None"], json!({"chill": 30, "speed": 0.7}));
    assert_eq!(result["Pinnacle"], json!({"chill": 30, "speed": 0.85}));
}

#[test]
fn physical_attack_leech_reports_life_mana_and_energy_shield_rates() {
    let vm = Vm::boot(
        bundle::shared().expect("bundle"),
        &VmConfig::default(),
        Arc::new(Deadline::new()),
    )
    .expect("vm boots");
    let measured = vm
        .eval_for_test(
            r#"
            wl.methods.newBuild()
            local b = wl.build()
            b.itemsTab:CreateDisplayItemFromRaw("Test Mace\nMarauding Mace\nQuality: 0\nAdds 100 to 100 Physical Damage")
            local item = b.itemsTab.displayItem
            b.itemsTab:AddDisplayItem(true)
            b.itemsTab.slots["Weapon 1"]:SetSelItemId(item.id)
            b.configTab.input.enemyLevel = 1
            b.configTab.input.customMods = table.concat({
                "Nearby enemies have 100% less Armour", "Your hits can't be evaded", "Never deal Critical Hits",
                "Leech 5% of Physical Damage as Life", "Leech 4% of Physical Damage as Mana",
                "Leech 3% of Physical Damage as Energy Shield"
            }, "\n")
            b.configTab:BuildModList()
            wl.recalc()
            local o = b.calcsTab.mainOutput
            return wl.json.encode({o.LifeLeechRateTotal, o.ManaLeechRateTotal, o.EnergyShieldLeechRateTotal})
            "#,
        )
        .expect("calculate attack leech");
    let rates: [f64; 3] = serde_json::from_str(&measured).expect("three numeric rates");
    for (actual, expected) in rates.into_iter().zip([8.09583333, 6.47666667, 4.85750000]) {
        assert!(
            (actual - expected).abs() < 0.00001,
            "actual={actual} expected={expected}"
        );
    }
}

#[test]
fn stock_libraries_are_unreachable_through_the_registry() {
    let d = Arc::new(Deadline::new());
    let vm =
        Vm::boot(bundle::shared().expect("bundle"), &VmConfig::default(), d).expect("vm boots");
    let loaded = vm.registry_loaded().expect("_LOADED");
    let names: Vec<&str> = loaded.iter().map(|(n, _)| n.as_str()).collect();
    for banned in ["ffi", "debug", "jit.util", "jit.opt", "jit.profile"] {
        assert!(
            !names.contains(&banned),
            "{banned} is still in the registry"
        );
    }
    for lib in ["os", "io", "jit"] {
        let entry = loaded.iter().find(|(n, _)| n == lib);
        assert_eq!(
            entry.map(|(_, same)| *same),
            Some(true),
            "registry {lib} differs from the sandbox global"
        );
    }
    let leaked = vm
        .eval_for_test(
            "local out = {} \
             for _, k in ipairs({'execute','remove','rename','exit','tmpname','getenv','setlocale'}) do \
               if os[k] ~= nil and k ~= 'getenv' then out[#out + 1] = k end \
             end \
             for _, k in ipairs({'module','getfenv','setfenv','newproxy'}) do \
               if rawget(_G, k) ~= nil then out[#out + 1] = k end \
             end \
             return table.concat(out, ',')",
        )
        .expect("eval");
    assert_eq!(leaked, "", "reachable: {leaked}");
}

#[test]
fn a_fresh_vm_does_not_answer_for_the_blank_character() {
    let engine = Engine::new(EngineOptions {
        vm: test_vm_config(),
        ..EngineOptions::default()
    });
    let status = ok_result(internal(&engine, "status", json!({})).expect("status"));
    assert_eq!(status["hasBuild"], json!(false));
    for method in [
        "outputs",
        "calcsSheet",
        "powerBase",
        "exportXml",
        "configOptions",
    ] {
        let v = internal(&engine, method, json!({})).expect("reply");
        assert_eq!(v["ok"], json!(false), "{method} answered without a build");
        assert!(
            v["error"]
                .as_str()
                .unwrap_or("")
                .contains("no build is loaded"),
            "{method}: {v}"
        );
    }
    ok_result(internal(&engine, "itemTypes", json!({})).expect("itemTypes"));
    ok_result(internal(&engine, "newBuild", json!({})).expect("newBuild"));
    ok_result(internal(&engine, "outputs", json!({})).expect("outputs after newBuild"));
}

#[test]
fn out_of_memory_retires_the_vm_and_the_next_call_gets_a_fresh_one() {
    let mut vm = test_vm_config();
    // Boot needs about 300 MiB. This leaves the test method little room to grow.
    vm.memory_limit = Some(640 << 20);
    let engine = Engine::new(EngineOptions {
        vm,
        ..EngineOptions::default()
    });
    ok_result(internal(&engine, "newBuild", json!({})).expect("newBuild"));
    let first = internal(&engine, "_eatMemory", json!({}));
    // The dispatcher's own xpcall may catch the error, or the state may fail outside it. Either
    // way the caller gets an error and never a result.
    match first {
        Ok(v) => assert_eq!(v["ok"], json!(false), "{v}"),
        Err(msg) => assert!(msg.contains("memory"), "{msg}"),
    }
    ok_result(internal(&engine, "newBuild", json!({})).expect("newBuild after OOM"));
    ok_result(internal(&engine, "outputs", json!({})).expect("outputs after OOM"));
    assert!(engine.live_vms() <= 2);
}

#[test]
fn oversized_builds_are_refused_before_they_load() {
    let (engine, _guard) = shared_engine_guard();
    let spec = "<Spec treeVersion=\"0_5\" nodes=\"\"/>".repeat(65);
    let xml = format!("<PathOfBuilding2><Build level=\"1\"/><Tree activeSpec=\"1\">{spec}</Tree></PathOfBuilding2>");
    let v = internal(engine, "loadBuild", json!({ "xml": xml })).expect("reply");
    assert_eq!(v["ok"], json!(false), "{v}");
    assert!(
        v["error"].as_str().unwrap_or("").contains("over the limit"),
        "{v}"
    );
}

#[test]
fn official_character_json_import_uses_pinned_pob_and_restores_the_loaded_build() {
    let (engine, _guard) = shared_engine_guard();
    let baseline =
        std::fs::read_to_string(fixtures_dir().join("sorceress-stormweaver-spark-es.xml"))
            .expect("baseline xml");
    ok_result(internal(engine, "loadBuild", json!({ "xml": baseline })).expect("loadBuild"));
    let before_outputs = ok_result(internal(engine, "outputs", json!({})).expect("before outputs"));

    let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("tests")
        .join("fixtures")
        .join("official-character")
        .join("sorceress-stormweaver.json");
    let response: Value =
        serde_json::from_str(&std::fs::read_to_string(fixture_path).expect("character fixture"))
            .expect("character json");
    let imported = ok_result(
        internal(
            engine,
            "importCharacter",
            json!({ "character": response["character"] }),
        )
        .expect("importCharacter"),
    );
    assert_eq!(imported["summary"]["className"], json!("Sorceress"));
    assert_eq!(imported["summary"]["ascendClassName"], json!("Stormweaver"));
    assert_eq!(imported["summary"]["level"], json!(42));
    assert_eq!(imported["limitations"], json!([]));
    assert!(
        imported["summary"]["socketGroupCount"]
            .as_u64()
            .unwrap_or(0)
            >= 1
    );
    assert!(imported["summary"]["allocatedNodes"].as_u64().unwrap_or(0) >= 2);
    let xml = imported["xml"].as_str().expect("imported xml");
    assert!(xml.contains("Ashen Staff"), "equipment missing");
    assert!(xml.contains("Spark"), "active skill missing");
    assert!(xml.contains("Rapid Casting I"), "support missing");
    assert!(xml.contains("44871"), "passive missing");

    let after_outputs = ok_result(internal(engine, "outputs", json!({})).expect("after outputs"));
    assert_eq!(
        before_outputs, after_outputs,
        "temporary import changed calculated outputs"
    );
    let after = ok_result(internal(engine, "exportXml", json!({})).expect("after export"));

    let mut third_set = response["character"].clone();
    third_set["passives"]["specialisations"]["set3"] = json!([40721]);
    third_set["passives"]["hashes"] = json!([40721, 64789, 44871]);
    let imported_set3 = ok_result(
        internal(engine, "importCharacter", json!({ "character": third_set }))
            .expect("third-set import"),
    );
    assert!(
        !imported_set3["limitations"]
            .as_array()
            .unwrap()
            .iter()
            .any(|reason| reason.as_str().is_some_and(|text| text.contains("set3"))),
        "PoB2 1.0 natively supports set3: {imported_set3}"
    );
    assert!(
        imported_set3["xml"]
            .as_str()
            .unwrap()
            .contains(r#"WeaponSet3 nodes="40721""#),
        "expected WeaponSet3 in exported XML: {}",
        imported_set3["xml"]
    );

    let mut broken_after_switch = response["character"].clone();
    broken_after_switch["skills"][0]["properties"][0]["values"] = json!([]);
    let failed = internal(
        engine,
        "importCharacter",
        json!({ "character": broken_after_switch }),
    )
    .expect("failed import reply");
    assert_eq!(failed["ok"], json!(false));
    assert!(
        failed["error"]
            .as_str()
            .unwrap_or("")
            .contains("Classes/ImportTab.lua"),
        "failure did not occur inside the temporary PoB import: {failed}"
    );
    let after_failure =
        ok_result(internal(engine, "exportXml", json!({})).expect("after failed export"));
    assert_eq!(
        after, after_failure,
        "failed import changed the loaded build"
    );
}

#[test]
fn abandoned_vms_are_capped() {
    let engine = Engine::new(EngineOptions {
        call_deadline: Duration::from_millis(300),
        watchdog_grace: Duration::from_millis(300),
        vm: test_vm_config(),
        ..EngineOptions::default()
    });
    for _ in 0..MAX_LIVE_VMS {
        ok_result(internal(&engine, "status", json!({})).expect("status"));
        let err = internal(&engine, "_spinForever", json!({})).expect_err("watchdog");
        assert!(err.contains("did not answer"), "{err}");
    }
    assert_eq!(engine.live_vms(), MAX_LIVE_VMS);
    let err = internal(&engine, "status", json!({})).expect_err("cap");
    assert!(err.contains("still running"), "{err}");
}

#[test]
fn sandbox_probe_flags_and_globals() {
    // Run against a fresh VM so upstream scripts (e.g. ModParser's non-local `_`) from other
    // tests cannot pollute `_G` before the snapshot check.
    let engine = Engine::new(EngineOptions {
        vm: test_vm_config(),
        ..EngineOptions::default()
    });
    let probe = ok_result(internal(&engine, "_sandboxProbe", json!({})).expect("probe"));
    let obj = probe.as_object().expect("probe object");
    for (key, value) in obj {
        if key != "globals" {
            assert_eq!(value, &json!(true), "sandbox flag {key} is not true");
        }
    }
    for key in [
        "ffiUnavailable",
        "ioPopenNil",
        "osExecuteNil",
        "osRemoveNil",
        "packageLoadlibNil",
        "stringDumpNil",
        "debugSethookNil",
        "bytecodeChunkRejected",
        "etcHostsNil",
        "writeOpenNil",
        "cpathEmpty",
        "moduleNil",
        "fenvNil",
        "newproxyNil",
        "jitOnInert",
        "loadedIsTrimmed",
    ] {
        assert_eq!(
            obj.get(key),
            Some(&json!(true)),
            "sandbox flag {key} missing"
        );
    }
    let globals: Vec<String> = obj["globals"]
        .as_array()
        .expect("globals array")
        .iter()
        .filter_map(|v| v.as_str().map(str::to_string))
        .collect();
    let expected: Vec<String> = GLOBALS_SNAPSHOT.iter().map(|s| s.to_string()).collect();
    assert_eq!(globals, expected, "global names changed; review the diff");
}

#[test]
fn unlisted_methods_never_reach_the_vm() {
    let engine = Engine::default();
    for method in ["_sandboxProbe", "noSuchMethod", "", "loadBuild "] {
        let err = Engine::block_on(engine.call(method.to_string(), "{}".to_string()))
            .expect("runtime")
            .expect_err("method must be rejected");
        assert!(err.contains("unknown PoB2 method"), "{err}");
    }
    assert!(
        !engine.status().booted,
        "a rejected call must not boot the VM"
    );
}

#[test]
fn status_does_not_boot() {
    let engine = Engine::default();
    let s = engine.status();
    assert!(!s.booted);
    assert!(s.boot_ms.is_none());
}

#[test]
fn argument_and_reply_caps() {
    let engine = shared_engine();
    let big = "x".repeat(MAX_ARGS_BYTES + 1);
    let err = Engine::block_on(engine.call_internal("status".into(), big))
        .expect("runtime")
        .expect_err("oversized args");
    assert!(err.contains("over the"), "{err}");

    let err = Engine::block_on(engine.call_internal("_bigReply".into(), "{}".into()))
        .expect("runtime")
        .expect_err("oversized reply");
    assert!(err.contains("over the"), "{err}");
    assert!(err.contains(&MAX_REPLY_BYTES.to_string()), "{err}");
    ok_result(internal(engine, "status", json!({})).expect("status"));
}

#[test]
fn deadline_hook_stops_a_plain_loop() {
    let engine = Engine::new(EngineOptions {
        call_deadline: Duration::from_secs(1),
        watchdog_grace: Duration::from_secs(10),
        vm: test_vm_config(),
        ..EngineOptions::default()
    });
    // VM startup has a separate deadline. Time only the call that exercises the loop hook.
    ok_result(internal(&engine, "status", json!({})).expect("boot before timing"));
    let started = std::time::Instant::now();
    let v = internal(&engine, "_spinPlain", json!({})).expect("reply");
    assert_eq!(v["ok"], json!(false), "{v}");
    assert!(
        v["error"].as_str().unwrap_or("").contains("deadline"),
        "the loop must end by the deadline hook: {v}"
    );
    assert!(started.elapsed() < Duration::from_secs(9));
    ok_result(internal(&engine, "status", json!({})).expect("status after timeout"));
}

fn within_tolerance(actual: f64, golden: f64) -> (bool, f64) {
    let diff = (actual - golden).abs();
    (diff <= 1e-6 + 1e-9 * golden.abs(), diff)
}

#[test]
fn fixtures_match_golden_outputs() {
    let dir = fixtures_dir();
    let mut names: Vec<String> = std::fs::read_dir(&dir)
        .expect("fixtures dir")
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter_map(|n| n.strip_suffix(".xml").map(str::to_string))
        .collect();
    names.sort();
    assert!(names.len() >= 7, "expected seven fixtures, found {names:?}");
    let (engine, _guard) = shared_engine_guard();
    let mut max_diff = 0.0_f64;
    for name in &names {
        let xml = std::fs::read_to_string(dir.join(format!("{name}.xml"))).expect("xml");
        let golden: Value = serde_json::from_str(
            &std::fs::read_to_string(dir.join("golden").join(format!("{name}.json")))
                .expect("golden file"),
        )
        .expect("golden json");
        ok_result(internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild"));
        let out = ok_result(internal(engine, "outputs", json!({})).expect("outputs"));
        let mut compared = 0;
        for (section, actual_obj) in [("player", &out["player"]), ("minion", &out["minion"])] {
            let Some(fields) = golden[section].as_object() else {
                continue;
            };
            for (field, want) in fields {
                let want = want.as_f64().expect("golden number");
                let got = actual_obj[field]
                    .as_f64()
                    .unwrap_or_else(|| panic!("{name}: {section}.{field} missing"));
                let (ok, diff) = within_tolerance(got, want);
                max_diff = max_diff.max(diff);
                assert!(ok, "{name}: {section}.{field} got {got}, golden {want}");
                compared += 1;
            }
        }
        assert!(compared >= 20, "{name}: only {compared} fields compared");
    }
    println!("largest golden difference: {max_diff:e}");
}

#[test]
fn bare_self_closing_specs_are_refused_before_loading() {
    let (engine, _guard) = shared_engine_guard();
    let spec = "<Spec/>".repeat(65);
    let xml = format!(
        "<PathOfBuilding2><Build level=\"1\"/><Tree activeSpec=\"1\">{spec}</Tree></PathOfBuilding2>"
    );
    let v = internal(engine, "loadBuild", json!({ "xml": xml })).expect("reply");
    assert_eq!(v["ok"], json!(false), "{v}");
    assert!(
        v["error"].as_str().unwrap_or("").contains("over the limit"),
        "{v}"
    );
}

#[test]
fn failed_set_calcs_skill_leaves_build_and_sheet_unchanged() {
    let dir = fixtures_dir();
    let xml = std::fs::read_to_string(dir.join("sorceress-stormweaver-spark-es.xml")).expect("xml");
    let (engine, _guard) = shared_engine_guard();
    ok_result(internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild"));
    let sheet_before = ok_result(internal(engine, "calcsSheet", json!({})).expect("calcsSheet"));
    let xml_before = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));

    let failed = internal(
        engine,
        "setCalcsSkill",
        json!({ "socketGroup": 1, "statSet": 2, "part": 99 }),
    )
    .expect("reply");
    assert_eq!(failed["ok"], json!(false), "{failed}");

    let sheet_after = ok_result(internal(engine, "calcsSheet", json!({})).expect("calcsSheet"));
    let xml_after = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));
    assert_eq!(sheet_before, sheet_after);
    assert_eq!(xml_before, xml_after);
}

#[test]
fn sceptre_self_swap_preserves_offhand_and_build_state() {
    let dir = fixtures_dir();
    let xml = std::fs::read_to_string(dir.join("witch-lich-skeletalwarrior.xml")).expect("xml");
    let (engine, _guard) = shared_engine_guard();
    ok_result(internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild"));
    let items = ok_result(internal(engine, "equippedItems", json!({})).expect("equippedItems"));
    let weapon1_raw = items
        .as_array()
        .expect("items array")
        .iter()
        .find(|item| item["slot"] == json!("Weapon 1"))
        .and_then(|item| item["raw"].as_str())
        .expect("Weapon 1 raw text")
        .to_string();

    let groups_before =
        ok_result(internal(engine, "outputs", json!({})).expect("outputs"))["socketGroups"].clone();
    let xml_before = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));

    let swap = ok_result(
        internal(
            engine,
            "itemSwapPower",
            json!({ "slot": "Weapon 1", "raw": weapon1_raw }),
        )
        .expect("itemSwapPower"),
    );
    let deltas = swap["deltas"].as_object().expect("deltas object");
    assert!(
        !deltas.contains_key("EnergyShield") && !deltas.contains_key("TotalEHP"),
        "sceptre self-swap unexpectedly dropped offhand: {deltas:?}"
    );

    let groups_after =
        ok_result(internal(engine, "outputs", json!({})).expect("outputs"))["socketGroups"].clone();
    let xml_after = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));
    assert_eq!(groups_before, groups_after);
    assert_eq!(xml_before, xml_after);
}

#[test]
fn node_power_does_not_leak_granted_skill_level() {
    let dir = fixtures_dir();
    let xml = std::fs::read_to_string(dir.join("witch-lich-skeletalwarrior.xml")).expect("xml");
    let (engine, _guard) = shared_engine_guard();
    ok_result(internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild"));
    let groups_before =
        ok_result(internal(engine, "outputs", json!({})).expect("outputs"))["socketGroups"].clone();
    let xml_before = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));

    ok_result(internal(engine, "nodePower", json!({ "nodeIds": [2254] })).expect("nodePower"));

    let groups_after =
        ok_result(internal(engine, "outputs", json!({})).expect("outputs"))["socketGroups"].clone();
    let xml_after = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));
    assert_eq!(groups_before, groups_after);
    assert_eq!(xml_before, xml_after);
}

#[test]
fn power_calls_do_not_leak_granted_skill_level() {
    let dir = fixtures_dir();
    let xml = std::fs::read_to_string(dir.join("witch-lich-skeletalwarrior.xml")).expect("xml");
    let (engine, _guard) = shared_engine_guard();
    ok_result(internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild"));
    let groups_before =
        ok_result(internal(engine, "outputs", json!({})).expect("outputs"))["socketGroups"].clone();
    let xml_before = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));

    for (label, method, args) in [
        ("powerBase", "powerBase", json!({})),
        (
            "skipped nodePower",
            "nodePower",
            json!({ "nodeIds": [999_999_999] }),
        ),
        (
            "gemSwapPower",
            "gemSwapPower",
            json!({ "socketGroup": 2, "gemIndex": 2, "nameSpec": "Rapid Casting I" }),
        ),
    ] {
        ok_result(internal(engine, method, args).expect(label));
        let groups_after = ok_result(internal(engine, "outputs", json!({})).expect("outputs"))
            ["socketGroups"]
            .clone();
        let xml_after = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));
        assert_eq!(groups_before, groups_after, "{label} leaked socketGroups");
        assert_eq!(xml_before, xml_after, "{label} leaked exportXml");
    }
}

#[test]
fn failed_set_main_and_calcs_skill_roll_back_on_missing_stat_sets_and_src_instance() {
    let dir = fixtures_dir();
    let xml = std::fs::read_to_string(dir.join("sorceress-stormweaver-spark-es.xml")).expect("xml");
    let d = Arc::new(Deadline::new());
    let vm = Vm::boot(bundle::shared().expect("bundle"), &test_vm_config(), d).expect("vm boots");
    let loaded: Value = serde_json::from_str(
        &vm.dispatch("loadBuild", &json!({ "xml": xml }).to_string())
            .expect("loadBuild dispatch"),
    )
    .expect("loadBuild json");
    ok_result(loaded);

    let res = vm
        .eval_for_test(
            r#"
            local b = wl.build()
            local orig_main = b.mainSocketGroup
            local orig_calcs = b.calcsTab.input.skill_number
            local group2 = b.skillsTab.socketGroupList[2]
            assert(orig_main ~= 2 and orig_calcs ~= 2, "expected fixture main and calcs groups ~= 2")

            local orig_recalc = wl.recalc
            local saved_ge, saved_stat_sets
            wl.recalc = function(...)
                wl.recalc = orig_recalc
                local res = orig_recalc(...)
                local eff = group2.displaySkillList[group2.mainActiveSkill or 1].activeEffect
                saved_ge = eff.grantedEffect
                saved_stat_sets = saved_ge.statSets
                saved_ge.statSets = nil
                return res
            end
            local ok1, err1 = pcall(wl.methods.setMainSkill, { socketGroup = 2, statSet = 1 })
            if saved_ge then
                saved_ge.statSets = saved_stat_sets
                saved_ge, saved_stat_sets = nil, nil
            end
            wl.recalc()
            assert(not ok1, "expected setMainSkill error on nil statSets")
            assert(tostring(err1):find("statSet 1 does not exist", 1, true), tostring(err1))
            assert(b.mainSocketGroup == orig_main, "mainSocketGroup did not roll back on nil statSets")

            wl.recalc = function(...)
                wl.recalc = orig_recalc
                local res = orig_recalc(...)
                group2.displaySkillList[group2.mainActiveSkill or 1].activeEffect.srcInstance = nil
                return res
            end
            local ok2, err2 = pcall(wl.methods.setMainSkill, { socketGroup = 2, statSet = 1 })
            assert(not ok2, "expected setMainSkill error on nil srcInstance")
            assert(tostring(err2):find("statSet 1 does not exist", 1, true), tostring(err2))
            assert(b.mainSocketGroup == orig_main, "mainSocketGroup did not roll back on nil srcInstance")

            wl.recalc = function(...)
                wl.recalc = orig_recalc
                local res = orig_recalc(...)
                group2.displaySkillListCalcs[group2.mainActiveSkillCalcs or 1].activeEffect.srcInstance = nil
                return res
            end
            local ok3, err3 = pcall(wl.methods.setCalcsSkill, { socketGroup = 2, statSet = 1 })
            assert(not ok3, "expected setCalcsSkill error on nil srcInstance")
            assert(tostring(err3):find("has no active skill", 1, true), tostring(err3))
            assert(b.calcsTab.input.skill_number == orig_calcs, "skill_number did not roll back on nil srcInstance")

            return "ok"
            "#,
        )
        .expect("eval");
    assert_eq!(res, "ok");
}

#[test]
fn bom_prefixed_bytecode_is_rejected_while_bom_text_loads() {
    let d = Arc::new(Deadline::new());
    let vm = Vm::boot(bundle::shared().expect("bundle"), &test_vm_config(), d).expect("vm boots");
    let res = vm
        .eval_for_test(
            r#"
            local text_fn, text_err = loadstring("\239\187\191return 'ok'")
            assert(text_fn and not text_err, tostring(text_err))
            assert(text_fn() == "ok")

            local function check_rejected(fn, err, label)
                assert(fn == nil, label .. " unexpectedly loaded")
                assert(tostring(err):find("loading precompiled bytecode is not allowed", 1, true), label .. ": " .. tostring(err))
            end

            local f1, e1 = loadstring("\239\187\191\27LJ\002")
            check_rejected(f1, e1, "loadstring single BOM")

            local f2, e2 = loadstring("\239\187\191\239\187\191\27LJ\002")
            check_rejected(f2, e2, "loadstring double BOM")

            local f3, e3 = load("\239\187\191\27LJ\002")
            check_rejected(f3, e3, "load string BOM")

            local parts, i = { "\239\187", "\191\27LJ\002" }, 0
            local f4, e4 = load(function()
                i = i + 1
                return parts[i]
            end)
            check_rejected(f4, e4, "load reader split BOM")

            return "ok"
            "#,
        )
        .expect("eval");
    assert_eq!(res, "ok");
}

#[test]
fn crafted_item_intrinsic_quality_obeys_patch_cap_and_round_trips() {
    let (engine, _guard) = shared_engine_guard();
    ok_result(internal(engine, "newBuild", json!({})).expect("newBuild"));
    for (mode, requested, expected) in [
        (None, 50, 40),
        (Some("0.5"), 50, 40),
        (Some("1.0"), 41, 41),
        (Some("1.0"), 51, 50),
    ] {
        let mut args = json!({"baseName": "Shortbow", "rarity": "NORMAL", "quality": requested});
        if let Some(mode) = mode {
            args["patchMode"] = json!(mode);
        }
        let crafted = ok_result(internal(engine, "craftItem", args).expect("craftItem"));
        let parsed = ok_result(
            internal(engine, "parseItem", json!({"raw": crafted["raw"]})).expect("parseItem"),
        );
        assert_eq!(parsed["quality"], expected, "{crafted}");
    }
}

#[test]
fn set_item_rolls_preserves_non_affix_line_edits_alongside_crafted_affix_rolls() {
    let (engine, _guard) = shared_engine_guard();
    ok_result(internal(engine, "newBuild", json!({})).expect("newBuild"));

    let affixes = ok_result(
        internal(
            engine,
            "itemAffixes",
            json!({ "baseName": "Rattling Sceptre" }),
        )
        .expect("itemAffixes"),
    );
    let prefix_mod_id = affixes["prefixes"]
        .as_array()
        .expect("prefixes array")
        .iter()
        .filter_map(|family| family["tiers"].as_array())
        .flatten()
        .find_map(|tier| {
            let lines = tier["lines"].as_array()?;
            if lines.len() == 1 {
                let line = lines[0].as_str()?;
                if line.contains('(') && line.contains('-') {
                    return tier["modId"].as_str().map(str::to_string);
                }
            }
            None
        })
        .expect("ranged prefix for Rattling Sceptre");

    let crafted = ok_result(
        internal(
            engine,
            "craftItem",
            json!({
                "baseName": "Rattling Sceptre",
                "rarity": "RARE",
                "prefixes": [{ "modId": prefix_mod_id, "roll": 0.5 }]
            }),
        )
        .expect("craftItem"),
    );
    let mixed_raw = format!(
        "{}\n+(10-20) to Strength",
        crafted["raw"].as_str().expect("crafted raw").trim_end()
    );
    let parsed =
        ok_result(internal(engine, "parseItem", json!({ "raw": mixed_raw })).expect("parseItem"));
    let explicit_lines = parsed["explicitLines"].as_array().expect("explicitLines");
    let str_line_index = explicit_lines
        .iter()
        .position(|l| l["line"].as_str().unwrap_or("").contains("to Strength"))
        .expect("Strength explicit line")
        + 1;

    let low = ok_result(
        internal(
            engine,
            "setItemRolls",
            json!({
                "raw": mixed_raw,
                "rolls": [
                    { "modId": prefix_mod_id, "roll": 0.0 },
                    { "lineIndex": str_line_index, "section": "explicit", "roll": 0.0 }
                ]
            }),
        )
        .expect("setItemRolls low"),
    );
    let high = ok_result(
        internal(
            engine,
            "setItemRolls",
            json!({
                "raw": mixed_raw,
                "rolls": [
                    { "modId": prefix_mod_id, "roll": 1.0 },
                    { "lineIndex": str_line_index, "section": "explicit", "roll": 1.0 }
                ]
            }),
        )
        .expect("setItemRolls high"),
    );

    let find_str = |res: &Value| {
        res["parsed"]["explicitLines"]
            .as_array()
            .expect("explicitLines")
            .iter()
            .find_map(|l| {
                let s = l["line"].as_str()?;
                s.contains("to Strength").then(|| s.to_string())
            })
    };
    let find_prefix = |res: &Value| {
        res["parsed"]["explicitLines"]
            .as_array()
            .expect("explicitLines")
            .iter()
            .find_map(|l| {
                (l["modId"].as_str() == Some(prefix_mod_id.as_str()))
                    .then(|| l["line"].as_str().unwrap_or("").to_string())
            })
    };

    assert_eq!(find_str(&low).as_deref(), Some("+10 to Strength"), "{low}");
    assert_eq!(
        find_str(&high).as_deref(),
        Some("+20 to Strength"),
        "{high}"
    );
    let low_prefix = find_prefix(&low).expect("low crafted prefix");
    let high_prefix = find_prefix(&high).expect("high crafted prefix");
    assert_ne!(
        low_prefix, high_prefix,
        "crafted prefix did not change: {low_prefix} vs {high_prefix}"
    );
}

#[test]
fn batch_evaluate_candidates_locks_boss_baseline_and_restores_state() {
    let dir = fixtures_dir();
    let (engine, _guard) = shared_engine_guard();

    for fixture in [
        "sorceress-stormweaver-spark-es.xml",
        "witch-lich-skeletalwarrior.xml",
    ] {
        let xml = std::fs::read_to_string(dir.join(fixture)).expect("xml");
        ok_result(internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild"));

        let outputs_before =
            ok_result(internal(engine, "outputs", json!({})).expect("outputs before"));
        let xml_before =
            ok_result(internal(engine, "exportXml", json!({})).expect("exportXml before"));

        let res = ok_result(
            internal(
                engine,
                "batchEvaluateCandidates",
                json!({
                    "bossPreset": "Pinnacle",
                    "budgetMs": 8000,
                    "candidates": [
                        { "id": "baseline-noop", "addNodeIds": [], "removeNodeIds": [] },
                        { "id": "add-node", "addNodeIds": [2254] }
                    ]
                }),
            )
            .expect("batchEvaluateCandidates"),
        );

        assert_eq!(
            res["configLock"]["bossPreset"],
            json!("Pinnacle"),
            "{fixture}: {res}"
        );
        assert_eq!(res["configLock"]["chargesForcedOff"], json!(true));
        assert_eq!(res["configLock"]["flasksForcedOff"], json!(true));
        assert!(res["baseStats"]["PhysicalMaximumHitTaken"].is_number());
        assert!(res["baseStats"]["EffectiveMovementSpeedMod"].is_number());
        let list = res["results"].as_array().expect("results array");
        assert_eq!(list.len(), 2, "{fixture}: {res}");
        assert_eq!(list[0]["ok"], json!(true));
        assert_eq!(list[1]["ok"], json!(true));
        assert!(list[0]["unbuffedRatioPct"].is_number(), "{fixture}: {res}");

        let outputs_after =
            ok_result(internal(engine, "outputs", json!({})).expect("outputs after"));
        let xml_after =
            ok_result(internal(engine, "exportXml", json!({})).expect("exportXml after"));
        assert_eq!(outputs_before, outputs_after, "{fixture}: outputs mutated");
        assert_eq!(xml_before, xml_after, "{fixture}: exportXml mutated");
    }
}

#[test]
fn scan_unique_synergies_respects_budget_and_preserves_build_state() {
    let dir = fixtures_dir();
    let xml = std::fs::read_to_string(dir.join("sorceress-stormweaver-spark-es.xml")).expect("xml");
    let (engine, _guard) = shared_engine_guard();
    ok_result(internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild"));

    let outputs_before = ok_result(internal(engine, "outputs", json!({})).expect("outputs"));
    let xml_before = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));

    let res = ok_result(
        internal(
            engine,
            "scanUniqueSynergies",
            json!({
                "bossPreset": "Pinnacle",
                "slots": ["Helmet", "Body Armour"],
                "maxUniqueScan": 15,
                "budgetTiersEx": [0, 20, 110],
                "includeUnknownPrice": true,
                "budgetMs": 3500
            }),
        )
        .expect("scanUniqueSynergies"),
    );

    assert!(res["uniqueScanned"].as_u64().unwrap_or(0) > 0, "{res}");
    assert!(res["evals"].as_u64().unwrap_or(0) > 0, "{res}");
    assert!(res["singles"].as_array().is_some());
    assert!(res["synergies"].as_array().is_some());
    assert_eq!(res["configLock"]["flasksForcedOff"], json!(true));

    let outputs_after = ok_result(internal(engine, "outputs", json!({})).expect("outputs"));
    let xml_after = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));
    assert_eq!(outputs_before, outputs_after);
    assert_eq!(xml_before, xml_after);
}

#[test]
fn ablate_candidate_returns_loo_and_breakdown_diffs_without_leaking_state() {
    let dir = fixtures_dir();
    let xml = std::fs::read_to_string(dir.join("sorceress-stormweaver-spark-es.xml")).expect("xml");
    let (engine, _guard) = shared_engine_guard();
    ok_result(internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild"));

    let outputs_before = ok_result(internal(engine, "outputs", json!({})).expect("outputs"));
    let xml_before = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));

    // Pick a real unique from PoB2's database so the ablation exercises both item + passive groups.
    let uniqs = ok_result(
        internal(engine, "uniques", json!({ "slot": "Helmet", "limit": 5 })).expect("uniques"),
    );
    let first_key = uniqs["uniques"][0]["key"]
        .as_str()
        .expect("at least one helmet unique");
    let uniq_item = ok_result(
        internal(engine, "uniqueItem", json!({ "name": first_key })).expect("uniqueItem"),
    );
    let uniq_raw = uniq_item["raw"].as_str().expect("unique raw").to_string();

    let res = ok_result(
        internal(
            engine,
            "ablateCandidate",
            json!({
                "bossPreset": "Pinnacle",
                "budgetMs": 8000,
                "groups": [
                    {
                        "id": "g-helm",
                        "label": format!("Unique: {first_key}"),
                        "kind": "unique",
                        "items": [{ "slot": "Helmet", "raw": uniq_raw }]
                    },
                    {
                        "id": "g-node",
                        "label": "Node 2254",
                        "kind": "passive_cluster",
                        "addNodeIds": [2254]
                    }
                ]
            }),
        )
        .expect("ablateCandidate"),
    );

    let ablations = res["ablations"].as_array().expect("ablations array");
    assert_eq!(ablations.len(), 2, "{res}");
    assert!(res["breakdownDiffs"].as_array().is_some(), "{res}");
    assert!(res["evals"].as_u64().unwrap_or(0) >= 4, "{res}");

    let outputs_after = ok_result(internal(engine, "outputs", json!({})).expect("outputs"));
    let xml_after = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));
    assert_eq!(outputs_before, outputs_after);
    assert_eq!(xml_before, xml_after);
}

#[test]
fn pr35_fixes_preserve_disabled_flasks_reject_unparsed_ablation_items_and_preserve_state() {
    let dir = fixtures_dir();
    let raw_xml =
        std::fs::read_to_string(dir.join("ranger-deadeye-lightningarrow.xml")).expect("xml");
    // Explicitly mark Flask 1 as disabled (`active="false"`) so `setSlot.active` is `false`.
    let xml = raw_xml.replacen(
        r#"<Slot itemId="11" itemPbURL="" name="Flask 1"/>"#,
        r#"<Slot active="false" itemId="11" itemPbURL="" name="Flask 1"/>"#,
        1,
    );
    assert!(
        xml.contains(r#"active="false""#),
        "fixture must contain Flask 1 slot"
    );

    let (engine, _guard) = shared_engine_guard();
    ok_result(internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild"));

    // 1. PR #35 #1: `with_boss_baseline` must restore `setSlot.active == false` (never `nil`).
    let xml_before = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));
    let batch_res = ok_result(
        internal(
            engine,
            "batchEvaluateCandidates",
            json!({
                "bossPreset": "Pinnacle",
                "budgetMs": 8000,
                "candidates": [{ "id": "noop", "addNodeIds": [] }]
            }),
        )
        .expect("batchEvaluateCandidates"),
    );
    assert_eq!(batch_res["timedOut"], json!(false));
    let xml_after_batch = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));
    assert_eq!(
        xml_before, xml_after_batch,
        "batchEvaluateCandidates must restore flask active=false without turning it into nil"
    );

    // 2. PR #35 #4: `ablateCandidate` must return an error on unparseable item text
    // instead of silently dropping the item and reporting ~0% delta, and must still restore state.
    let bad_ablate = internal(
        engine,
        "ablateCandidate",
        json!({
            "bossPreset": "Pinnacle",
            "budgetMs": 5000,
            "groups": [
                {
                    "id": "g-bad",
                    "label": "Broken Unique",
                    "kind": "unique",
                    "items": [{ "slot": "Helmet", "raw": "NOT A VALID POE2 ITEM" }]
                }
            ]
        }),
    );
    let err_msg = match bad_ablate {
        Err(e) => e,
        Ok(v) if v.get("ok") == Some(&json!(false)) => v
            .get("error")
            .and_then(|e| e.as_str())
            .unwrap_or("")
            .to_string(),
        Ok(v) => panic!("expected ablateCandidate to fail on unparseable item, got {v}"),
    };
    assert!(
        err_msg.contains("item parse failed"),
        "expected item parse error, got: {err_msg}"
    );

    let xml_after_err = ok_result(internal(engine, "exportXml", json!({})).expect("exportXml"));
    assert_eq!(
        xml_before, xml_after_err,
        "failed ablateCandidate must roll back build state cleanly"
    );
}

#[test]
fn release_1_0_duelist_master_at_arms_set3_variant_and_full_dps_calculate() {
    let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1" viewMode="TREE" level="85" className="Duelist" ascendClassName="Master at Arms" mainSocketGroup="1" characterLevelAutoMode="false" buildName="Duelist 1.0 Set3 Test"/>
	<Tree activeSpec="1">
		<Spec title="Launch" treeVersion="1_0" classId="3" ascendClassId="1" classInternalId="3" ascendancyInternalId="Duelist1" secondaryAscendClassId="0" masteryEffects="" nodes="50986,62386,34463,50042,42459,635,40578,13437,49122">
			<WeaponSet3 nodes="13437"/>
			<Sockets/>
			<Overrides>
				<VariantOverride nodeId="635" effectId="19993"/>
			</Overrides>
		</Spec>
	</Tree>
	<Skills activeSkillSet="1" defaultGemLevel="normalMaximum" defaultGemQuality="0">
		<SkillSet id="1">
			<Skill enabled="true" includeInFullDPS="true" label="Lightning Arrow" groupCount="2" set1="true" set2="true" set3="true" mainActiveSkill="1" mainActiveSkillCalcs="1">
				<Gem nameSpec="Lightning Arrow" skillId="LightningArrowPlayer" level="20" quality="20" enabled="true" count="2"/>
				<Gem nameSpec="Rapid Attacks I" skillId="SupportRapidAttacksPlayer" level="20" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="true" includeInFullDPS="true" label="Spark" groupCount="1" set1="true" set2="true" set3="true" mainActiveSkill="1" mainActiveSkillCalcs="1">
				<Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true" count="1"/>
			</Skill>
		</SkillSet>
	</Skills>
	<Items activeItemSet="1" weaponSet="3">
		<Item id="1">Rarity: RARE
Test Bow
Gemini Bow
Quality: 20
Adds 60 to 120 Physical Damage
20% increased Attack Speed</Item>
		<Item id="2">Rarity: RARE
Test Quiver
Visceral Quiver
Adds 10 to 20 Fire Damage to Attacks</Item>
		<ItemSet id="1" title="Default" weaponSet="3">
			<Slot name="Weapon 1 Set 3" itemId="1"/>
			<Slot name="Weapon 2 Set 3" itemId="2"/>
		</ItemSet>
	</Items>
	<Config activeConfigSet="1">
		<ConfigSet id="1" title="Default"/>
	</Config>
</PathOfBuilding2>"#;

    let (engine, _guard) = shared_engine_guard();
    let loaded =
        ok_result(internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild"));
    assert_eq!(loaded["summary"]["treeVersion"], json!("1_0"));
    assert_eq!(loaded["summary"]["className"], json!("Duelist"));
    assert_eq!(
        loaded["summary"]["ascendClassName"],
        json!("Master at Arms")
    );

    let out = ok_result(internal(engine, "outputs", json!({})).expect("outputs"));
    assert_eq!(out["weaponSet"], json!(3));
    assert_eq!(out["passiveOwnership"]["13437"], json!(3));
    let player = &out["player"];
    let combined = player["CombinedDPS"].as_f64().expect("CombinedDPS");
    let full = out["fullDps"]["combinedDPS"].as_f64().expect("FullDPS");
    assert!(
        combined > 100.0,
        "expected positive CombinedDPS, got {combined}"
    );
    assert!(
        full > combined,
        "expected FullDPS ({full}) > CombinedDPS ({combined}) with count=2 + Spark"
    );
    assert!(player["Life"].as_f64().unwrap_or(0.0) > 500.0);

    let slots = ok_result(internal(engine, "slotNames", json!({})).expect("slotNames"));
    let w1_set3 = slots
        .as_array()
        .expect("slots array")
        .iter()
        .find(|s| s["name"] == json!("Weapon 1 Set 3"))
        .expect("Weapon 1 Set 3 slot");
    assert_eq!(w1_set3["active"], json!(true));
    assert_eq!(w1_set3["weaponSet"], json!(3));

    let set_full = ok_result(
        internal(
            engine,
            "setFullDps",
            json!({ "socketGroup": 2, "include": false, "count": 1 }),
        )
        .expect("setFullDps"),
    );
    assert_eq!(set_full["includeInFullDPS"], json!(false));
    let out_after =
        ok_result(internal(engine, "outputs", json!({})).expect("outputs after setFullDps"));
    let full_after = out_after["fullDps"]["combinedDPS"]
        .as_f64()
        .expect("FullDPS after");
    assert!(
        full_after < full,
        "disabling group 2 in FullDPS must reduce FullDPS: {full_after} < {full}"
    );
}

#[test]
fn bloodmarked_weapon_skill_crafting_and_damage_scaling() {
    let (engine, _guard) = shared_engine_guard();
    let base_xml = r#"<PathOfBuilding2>
	<Build level="90" targetVersion="0_1" className="Witch" ascendClassName="Infernalist" mainSocketGroup="1"/>
	<Tree activeSpec="1">
		<Spec treeVersion="1_0" classId="3" ascendClassId="2" nodes="54447"/>
	</Tree>
	<Skills activeSkillSet="1">
		<SkillSet id="1"/>
	</Skills>
	<Items activeItemSet="1">
		<ItemSet id="1" title="Default"/>
	</Items>
	<Config activeConfigSet="1">
		<ConfigSet id="1" title="Default"/>
	</Config>
</PathOfBuilding2>"#;
    ok_result(internal(engine, "loadBuild", json!({ "xml": base_xml })).expect("loadBuild"));

    // 1. Verify itemAffixes exposes Bloodmarked Elemental Discharge for Attuned Wand
    //    and Dec 24 (1.0.1) Bloodvial of Eldra suffixes for Tower Shield.
    let wand_affixes = ok_result(
        internal(
            engine,
            "itemAffixes",
            json!({ "baseName": "Attuned Wand", "itemLevel": 82 }),
        )
        .expect("itemAffixes wand"),
    );
    let wand_bm = wand_affixes["bloodmarked"]
        .as_array()
        .expect("bloodmarked array on wand");
    let ed_mod = wand_bm
        .iter()
        .find(|m| m["modId"] == json!("ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1"))
        .expect("Elemental Discharge Bloodmarked mod on Attuned Wand");
    assert_eq!(ed_mod["grantedSkillName"], json!("Elemental Discharge"));
    assert_eq!(
        ed_mod["grantedSkillId"],
        json!("TriggeredElementalDischargeOnConsumeIgnitePlayer")
    );

    let shield_affixes = ok_result(
        internal(
            engine,
            "itemAffixes",
            json!({ "baseName": "Splintered Tower Shield", "itemLevel": 82 }),
        )
        .expect("itemAffixes shield"),
    );
    let shield_bm = shield_affixes["bloodmarked"]
        .as_array()
        .expect("bloodmarked array on shield");
    for expected_id in [
        "ConquerorsShieldFociAdditionalTotem1",
        "ConquerorsShieldFociCooldownRecovery1",
        "ConquerorsShieldFociReducedCritDamageTaken1",
        "ConquerorsShieldMaxBlock1",
    ] {
        assert!(
            shield_bm.iter().any(|m| m["modId"] == json!(expected_id)),
            "missing Dec 24 1.0.1 Eldra shield suffix {expected_id}"
        );
    }

    // 2. Craft a Bloodmarked Elemental Discharge Lv19 Attuned Wand and equip it in Weapon 1.
    let crafted_base = ok_result(
        internal(
            engine,
            "craftItem",
            json!({
                "baseName": "Attuned Wand",
                "rarity": "RARE",
                "name": "Discharge Proof",
                "itemLevel": 82,
                "bloodmarked": [{
                    "modId": "ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1",
                    "skillLevel": 19
                }]
            }),
        )
        .expect("craftItem base"),
    );
    let raw_base = crafted_base["raw"].as_str().expect("raw base wand");
    assert!(
        raw_base.contains("Grants Skill: Level 19 Elemental Discharge"),
        "missing implicit granted skill line:\n{raw_base}"
    );
    let granted = crafted_base["parsed"]["grantedSkills"]
        .as_array()
        .expect("grantedSkills array");
    assert!(
        granted.iter().any(|g| {
            g["skillId"] == json!("TriggeredElementalDischargeOnConsumeIgnitePlayer")
                && g["level"] == json!(19)
        }),
        "PoB2 did not parse Elemental Discharge grantedSkills: {granted:?}"
    );

    // 3. Equip base wand, upgrade with +3 to Level of all Spell Skills, and link support gems via Item source.
    let build_with_wand = |raw: &str, with_supports: bool| -> String {
        let supports = if with_supports {
            r#"
				<Gem nameSpec="Elemental Focus" skillId="SupportElementalFocusPlayer" gemId="Metadata/Items/Gems/SupportGemElementalFocus" level="20" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Concentrated Area" skillId="SupportConcentratedAreaPlayer" gemId="Metadata/Items/Gems/SupportGemConcentratedArea" level="20" quality="0" enabled="true" count="1"/>"#
        } else {
            ""
        };
        format!(
            r#"<PathOfBuilding2>
	<Build level="90" targetVersion="0_1" className="Witch" ascendClassName="Infernalist" mainSocketGroup="1"/>
	<Tree activeSpec="1">
		<Spec treeVersion="1_0" classId="3" ascendClassId="2" nodes="54447"/>
	</Tree>
	<Skills activeSkillSet="1">
		<SkillSet id="1">
			<Skill enabled="true" includeInFullDPS="true" label="Elemental Discharge" source="Item:1:Discharge Proof, Attuned Wand" slot="Weapon 1" set1="true" set2="true" set3="true" mainActiveSkill="1" mainActiveSkillCalcs="1">
				<Gem nameSpec="Elemental Discharge" skillId="TriggeredElementalDischargeOnConsumeIgnitePlayer" level="19" quality="0" enabled="true" count="1"/>{supports}
			</Skill>
		</SkillSet>
	</Skills>
	<Items activeItemSet="1">
		<Item id="1">{raw}</Item>
		<ItemSet id="1" title="Default">
			<Slot name="Weapon 1" itemId="1"/>
		</ItemSet>
	</Items>
	<Config activeConfigSet="1">
		<ConfigSet id="1" title="Default"/>
	</Config>
</PathOfBuilding2>"#
        )
    };

    ok_result(
        internal(
            engine,
            "loadBuild",
            json!({ "xml": build_with_wand(raw_base, false) }),
        )
        .expect("loadBuild base wand"),
    );
    let out_ed_base = ok_result(internal(engine, "outputs", json!({})).expect("outputs ED base"));
    assert_eq!(
        out_ed_base["mainSkill"]["skillId"],
        json!("TriggeredElementalDischargeOnConsumeIgnitePlayer")
    );
    let avg_base = out_ed_base["player"]["AverageDamage"]
        .as_f64()
        .expect("AverageDamage base");
    assert!(
        (avg_base - 801.9).abs() < 1.0,
        "expected Lv19 Elemental Discharge base avg ~801.9, got {avg_base}"
    );

    let crafted_plus3 = ok_result(
        internal(
            engine,
            "craftItem",
            json!({
                "baseName": "Attuned Wand",
                "rarity": "RARE",
                "name": "Discharge Proof",
                "itemLevel": 82,
                "bloodmarked": [{
                    "modId": "ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1",
                    "skillLevel": 19
                }],
                "customLines": ["+3 to Level of all Spell Skills"]
            }),
        )
        .expect("craftItem +3"),
    );
    let raw_plus3 = crafted_plus3["raw"].as_str().expect("raw +3 wand");
    ok_result(
        internal(
            engine,
            "loadBuild",
            json!({ "xml": build_with_wand(raw_plus3, false) }),
        )
        .expect("loadBuild +3 wand"),
    );
    let out_ed_plus3 = ok_result(internal(engine, "outputs", json!({})).expect("outputs ED +3"));
    let avg_plus3 = out_ed_plus3["player"]["AverageDamage"]
        .as_f64()
        .expect("AverageDamage +3");
    assert!(
        (avg_plus3 - 1247.95).abs() < 1.0,
        "expected +3 Spell Skills Elemental Discharge avg ~1247.95, got {avg_plus3}"
    );

    ok_result(
        internal(
            engine,
            "loadBuild",
            json!({ "xml": build_with_wand(raw_plus3, true) }),
        )
        .expect("loadBuild supported wand"),
    );
    let out_ed_supported =
        ok_result(internal(engine, "outputs", json!({})).expect("outputs ED supported"));
    let avg_supported = out_ed_supported["player"]["AverageDamage"]
        .as_f64()
        .expect("AverageDamage supported");
    assert!(
        (avg_supported - 2028.125).abs() < 1.0,
        "expected supported Elemental Discharge avg ~2028.125, got {avg_supported}"
    );
    assert!(avg_plus3 > avg_base * 1.5);
    assert!(avg_supported > avg_plus3 * 1.6);
}

#[test]
fn timeless_probe_heroic_and_hate_with_desecrated_overrides() {
    let (engine, _guard) = shared_engine_guard();
    // Connected 1.0 Witch path from start (54447) through jewel socket 28544,
    // including in-radius notables 13542 (Loose Flesh), 33922 (Stripped Defences)
    // and out-of-radius notable 2254 (Pure Energy).
    let xml = r#"<PathOfBuilding2>
	<Build level="90" targetVersion="0_1" className="Witch" ascendClassName="Infernalist" mainSocketGroup="1"/>
	<Tree activeSpec="1">
		<Spec treeVersion="1_0" classId="3" ascendClassId="2" nodes="54447,44871,56216,9485,60685,1826,39037,11672,40783,15358,10320,14548,3443,55180,28544,21540,27658,13542,24035,60741,33922,30346,29695,43736,2254"/>
	</Tree>
	<Skills activeSkillSet="1">
		<SkillSet id="1">
			<Skill enabled="true" includeInFullDPS="true" label="Fireball" set1="true" set2="true" set3="true" mainActiveSkill="1" mainActiveSkillCalcs="1">
				<Gem nameSpec="Fireball" skillId="FireballPlayer" gemId="Metadata/Items/Gems/SkillGemFireball" level="20" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Elemental Focus" skillId="SupportElementalFocusPlayer" gemId="Metadata/Items/Gems/SupportGemElementalFocus" level="20" quality="0" enabled="true" count="1"/>
			</Skill>
		</SkillSet>
	</Skills>
	<Items activeItemSet="1">
		<Item id="1">Rarity: RARE
Test Vestment
Vile Robe
Energy Shield: 350
+100 to maximum Life
+35% to Fire Resistance
+35% to Cold Resistance
+35% to Lightning Resistance</Item>
		<ItemSet id="1" title="Default">
			<Slot name="Body Armour" itemId="1"/>
		</ItemSet>
	</Items>
	<Config activeConfigSet="1">
		<ConfigSet id="1" title="Default">
			<Input name="enemyIsBoss" string="Pinnacle"/>
		</ConfigSet>
	</Config>
</PathOfBuilding2>"#;

    ok_result(
        internal(engine, "loadBuild", json!({ "xml": xml })).expect("loadBuild timeless probe"),
    );
    let before = ok_result(internal(engine, "outputs", json!({})).expect("outputs before probe"));
    let before_dps = before["player"]["CombinedDPS"]
        .as_f64()
        .expect("CombinedDPS before");
    let before_ehp = before["player"]["TotalEHP"]
        .as_f64()
        .expect("TotalEHP before");
    assert!(before_dps > 0.0 && before_ehp > 0.0);

    let heroic = ok_result(
        internal(
            engine,
            "timelessProbe",
            json!({
                "family": "heroic",
                "includeKeystones": true,
                "lossNodeIds": [13542, 33922]
            }),
        )
        .expect("timelessProbe heroic"),
    );
    let heroic_notables = heroic["notables"].as_array().expect("heroic notables");
    let heroic_keystones = heroic["keystones"].as_array().expect("heroic keystones");
    assert_eq!(heroic_notables.len(), 37);
    assert_eq!(heroic_keystones.len(), 3);
    assert_eq!(
        heroic["desecrated"].as_array().expect("desecrated").len(),
        0
    );
    let druidic = heroic_notables
        .iter()
        .find(|n| n["id"] == json!("kalguur_notable30"))
        .expect("kalguur_notable30 Druidic Training");
    assert_eq!(druidic["parsed"], json!(true));
    assert!(
        druidic["dpsDelta100"].as_i64().unwrap_or(0) > 0,
        "expected Druidic Training (+40% Spell Dmg) positive DPS delta: {druidic}"
    );
    assert!(
        heroic["lostDps100"]["13542"].is_i64() || heroic["lostEhp100"]["13542"].is_i64(),
        "expected removal delta for allocated notable 13542: {}",
        heroic["lostDps100"]
    );

    // Probing must be strictly read-only on build state.
    let after = ok_result(internal(engine, "outputs", json!({})).expect("outputs after probe"));
    assert_eq!(
        before["player"]["CombinedDPS"],
        after["player"]["CombinedDPS"]
    );
    assert_eq!(before["player"]["TotalEHP"], after["player"]["TotalEHP"]);

    let hate = ok_result(
        internal(
            engine,
            "timelessProbe",
            json!({
                "family": "hate",
                "extraTribute": 100,
                "includeAllDesecrated": true,
                "includeKeystones": true
            }),
        )
        .expect("timelessProbe hate"),
    );
    let hate_notables = hate["notables"].as_array().expect("hate notables");
    let hate_desecrated = hate["desecrated"].as_array().expect("hate desecrated");
    let hate_keystones = hate["keystones"].as_array().expect("hate keystones");
    assert_eq!(hate_notables.len(), 29);
    assert_eq!(hate_desecrated.len(), 25);
    assert_eq!(hate_keystones.len(), 5);
    assert!(
        hate["probedTribute"].as_f64().unwrap_or(0.0)
            >= hate["baseTribute"].as_f64().unwrap_or(0.0) + 100.0
    );

    let ephemeral = hate_desecrated
        .iter()
        .find(|n| n["id"] == json!("abyss_notable_override_1"))
        .expect("Ephemeral Contact");
    let calloused = hate_desecrated
        .iter()
        .find(|n| n["id"] == json!("abyss_notable_override_8"))
        .expect("Calloused Marrow");
    let kingslayer = hate_desecrated
        .iter()
        .find(|n| n["id"] == json!("abyss_notable_override_24"))
        .expect("Kingslayer");
    assert_eq!(ephemeral["parsed"], json!(true), "ephemeral={ephemeral}");
    assert_eq!(calloused["parsed"], json!(true), "calloused={calloused}");
    assert_eq!(kingslayer["parsed"], json!(true), "kingslayer={kingslayer}");
    assert!(
        calloused["ehpDelta100"].as_i64().unwrap_or(0) > 0,
        "expected Calloused Marrow (+5% max Life at >=100 Tribute) positive EHP delta: {calloused}"
    );
    assert!(
        kingslayer["dpsDelta100"].as_i64().unwrap_or(0) > 0,
        "expected Kingslayer (+50% Hit Dmg vs Rare/Unique at >=100 Tribute) positive DPS delta: {kingslayer}"
    );

    eprintln!(
        "[TIMELESS_PROBE_EVIDENCE] heroic: calcs={}, ms={:.1}, unparsed={}, druidic_dps_delta={:.2} | hate: calcs={}, ms={:.1}, probedTribute={}, unparsed={}, ephemeral_ehp={:?}, calloused_ehp={:?}, kingslayer_dps={:?}",
        heroic["calcs"],
        heroic["ms"].as_f64().unwrap_or(0.0),
        heroic["unparsedNotables"],
        druidic["dpsDelta100"].as_f64().unwrap_or(0.0) / 100.0,
        hate["calcs"],
        hate["ms"].as_f64().unwrap_or(0.0),
        hate["probedTribute"],
        hate["unparsedNotables"],
        ephemeral["ehpDelta100"],
        calloused["ehpDelta100"],
        kingslayer["dpsDelta100"],
    );
}

#[test]
fn timeless_load_build_applies_conquered_notables_and_respects_radius_and_tribute() {
    let (engine, _guard) = shared_engine_guard();
    let make_xml = |jewel_raw: &str, overrides_xml: &str, custom_mods: &str| -> String {
        format!(
            r#"<PathOfBuilding2>
	<Build level="90" targetVersion="0_1" className="Witch" ascendClassName="Infernalist" mainSocketGroup="1"/>
	<Tree activeSpec="1">
		<Spec treeVersion="1_0" classId="3" ascendClassId="2" nodes="54447,44871,56216,9485,60685,1826,39037,11672,40783,15358,10320,14548,3443,55180,28544,21540,27658,13542,24035,60741,33922,30346,29695,43736,2254">
			<Sockets>
				<Socket nodeId="28544" itemId="2"/>
			</Sockets>
			{overrides_xml}
		</Spec>
	</Tree>
	<Skills activeSkillSet="1">
		<SkillSet id="1">
			<Skill enabled="true" includeInFullDPS="true" label="Fireball" set1="true" set2="true" set3="true" mainActiveSkill="1" mainActiveSkillCalcs="1">
				<Gem nameSpec="Fireball" skillId="FireballPlayer" gemId="Metadata/Items/Gems/SkillGemFireball" level="20" quality="0" enabled="true" count="1"/>
			</Skill>
		</SkillSet>
	</Skills>
	<Items activeItemSet="1">
		<Item id="1">Rarity: RARE
Test Vestment
Vile Robe
Energy Shield: 350
+100 to maximum Life</Item>
		<Item id="2">{jewel_raw}</Item>
		<ItemSet id="1" title="Default">
			<Slot name="Body Armour" itemId="1"/>
		</ItemSet>
	</Items>
	<Config activeConfigSet="1">
		<ConfigSet id="1" title="Default">
			<Input name="customMods" string="{custom_mods}"/>
		</ConfigSet>
	</Config>
</PathOfBuilding2>"#
        )
    };

    // 1. Heroic Tragedy: in-radius 13542 -> Druidic Training (+40% Spell Dmg), out-of-radius 2254 ignored.
    let heroic_jewel = "Rarity: UNIQUE\nHeroic Tragedy\nTimeless Jewel\nRadius: Very Large\nLimited to: 1 Historic\nRemembrancing 5112 songworthy deeds by the line of Vorana\nPassives in radius are Conquered by the Kalguur";
    let heroic_base_xml = make_xml(heroic_jewel, "", "");
    let heroic_ovr_xml = make_xml(
        heroic_jewel,
        r#"<WlTimelessOverrides version="1">
				<TimelessSocket socketId="28544" family="heroic" seed="5112" leader="Vorana">
					<Notable nodeId="13542" legionId="kalguur_notable30"/>
					<Notable nodeId="2254" legionId="kalguur_notable1"/>
				</TimelessSocket>
			</WlTimelessOverrides>"#,
        "",
    );
    ok_result(
        internal(engine, "loadBuild", json!({ "xml": heroic_base_xml })).expect("load heroic base"),
    );
    let heroic_base =
        ok_result(internal(engine, "outputs", json!({})).expect("outputs heroic base"));
    let base_dps = heroic_base["player"]["CombinedDPS"]
        .as_f64()
        .expect("heroic base dps");
    assert!(heroic_base["timelessConquered"].is_null());

    ok_result(
        internal(engine, "loadBuild", json!({ "xml": heroic_ovr_xml })).expect("load heroic ovr"),
    );
    let heroic_ovr = ok_result(internal(engine, "outputs", json!({})).expect("outputs heroic ovr"));
    let ovr_dps = heroic_ovr["player"]["CombinedDPS"]
        .as_f64()
        .expect("heroic ovr dps");
    assert_eq!(
        heroic_ovr["timelessConquered"]["13542"]["id"],
        json!("kalguur_notable30")
    );
    assert!(
        heroic_ovr["timelessConquered"]["2254"].is_null(),
        "out-of-radius notable 2254 must not be conquered: {}",
        heroic_ovr["timelessConquered"]
    );
    assert!(
        ovr_dps > base_dps,
        "Druidic Training (+40% Spell Dmg) must increase CombinedDPS: base={base_dps}, ovr={ovr_dps}"
    );

    // 2. Undying Hate: 6 normal smalls in socket 28544 radius -> Tribute = 30.
    //    13542 -> Ancient Bastion (4% inc max ES per 10 Tribute = +12% ES at 30 Tribute).
    //    33922 -> Calloused Marrow (5% inc max Life if you have at least 100 Tribute).
    let hate_jewel_clean = "Rarity: UNIQUE\nUndying Hate\nTimeless Jewel\nLimited to: 1 Historic\nRadius: Very Large\nImplicits: 0\nGlorifying the defilement of 12345 souls in tribute to Amanamu\nPassives in radius are Conquered by the Abyssals\nHistoric";
    let hate_base_xml = make_xml(hate_jewel_clean, "", "");
    let hate_ovr_xml = make_xml(
        hate_jewel_clean,
        r#"<WlTimelessOverrides version="1">
				<TimelessSocket socketId="28544" family="hate" seed="12345" leader="Amanamu" desecrated="abyss_notable_override_8">
					<Notable nodeId="13542" legionId="abyss_notable_25"/>
					<Notable nodeId="33922" legionId="abyss_notable_override_8"/>
				</TimelessSocket>
			</WlTimelessOverrides>"#,
        "",
    );
    let hate_ovr_100_xml = make_xml(
        hate_jewel_clean,
        r#"<WlTimelessOverrides version="1">
				<TimelessSocket socketId="28544" family="hate" seed="12345" leader="Amanamu" desecrated="abyss_notable_override_8">
					<Notable nodeId="13542" legionId="abyss_notable_25"/>
					<Notable nodeId="33922" legionId="abyss_notable_override_8"/>
				</TimelessSocket>
			</WlTimelessOverrides>"#,
        "+80 to Tribute",
    );

    ok_result(
        internal(engine, "loadBuild", json!({ "xml": hate_base_xml })).expect("load hate base"),
    );
    let hate_base = ok_result(internal(engine, "outputs", json!({})).expect("outputs hate base"));
    let hate_tribute = hate_base["player"]["Tribute"]
        .as_f64()
        .expect("hate base Tribute");
    let hate_base_es = hate_base["player"]["EnergyShield"]
        .as_f64()
        .expect("hate base ES");
    let hate_base_life = hate_base["player"]["Life"]
        .as_f64()
        .expect("hate base Life");
    assert_eq!(
        hate_tribute, 30.0,
        "expected 6 normal smalls * 5 Tribute = 30"
    );

    ok_result(
        internal(engine, "loadBuild", json!({ "xml": hate_ovr_xml })).expect("load hate ovr"),
    );
    let hate_ovr = ok_result(internal(engine, "outputs", json!({})).expect("outputs hate ovr"));
    let hate_ovr_es = hate_ovr["player"]["EnergyShield"]
        .as_f64()
        .expect("hate ovr ES");
    let hate_ovr_life = hate_ovr["player"]["Life"].as_f64().expect("hate ovr Life");
    assert_eq!(
        hate_ovr["timelessConquered"]["13542"]["id"],
        json!("abyss_notable_25")
    );
    assert_eq!(
        hate_ovr["timelessConquered"]["33922"]["id"],
        json!("abyss_notable_override_8")
    );
    assert!(
        hate_ovr_es > hate_base_es,
        "Ancient Bastion (+4% ES per 10 Tribute) must raise ES at 30 Tribute: base={hate_base_es}, ovr={hate_ovr_es}"
    );
    assert_eq!(
        hate_ovr_life, hate_base_life,
        "Calloused Marrow (requires 100 Tribute) must NOT activate at 30 Tribute"
    );

    ok_result(
        internal(engine, "loadBuild", json!({ "xml": hate_ovr_100_xml }))
            .expect("load hate ovr 110"),
    );
    let hate_ovr_100 =
        ok_result(internal(engine, "outputs", json!({})).expect("outputs hate ovr 110"));
    let hate_100_tribute = hate_ovr_100["player"]["Tribute"]
        .as_f64()
        .expect("Tribute 110");
    let hate_100_life = hate_ovr_100["player"]["Life"].as_f64().expect("Life 110");
    let hate_100_es = hate_ovr_100["player"]["EnergyShield"]
        .as_f64()
        .expect("ES 110");
    assert_eq!(hate_100_tribute, 110.0);
    assert!(
        hate_100_life > hate_ovr_life,
        "Calloused Marrow (+5% max Life at >=100 Tribute) must activate at 110 Tribute: at30={hate_ovr_life}, at110={hate_100_life}"
    );
    assert!(
        hate_100_es > hate_ovr_es,
        "Ancient Bastion must scale further at 110 Tribute vs 30 Tribute: at30={hate_ovr_es}, at110={hate_100_es}"
    );

    // 2b. Persisted tributeOverride on <TimelessSocket> must apply in runtime without customMods
    //     (both above natural Tribute=30 and below natural Tribute=30).
    let hate_tribute_ovr_110_xml = make_xml(
        hate_jewel_clean,
        r#"<WlTimelessOverrides version="1">
				<TimelessSocket socketId="28544" family="hate" seed="12345" leader="Amanamu" desecrated="abyss_notable_override_8" tributeOverride="110">
					<Notable nodeId="13542" legionId="abyss_notable_25"/>
					<Notable nodeId="33922" legionId="abyss_notable_override_8"/>
				</TimelessSocket>
			</WlTimelessOverrides>"#,
        "",
    );
    ok_result(
        internal(
            engine,
            "loadBuild",
            json!({ "xml": hate_tribute_ovr_110_xml }),
        )
        .expect("load hate tributeOverride 110"),
    );
    let hate_tribute_ovr_110 = ok_result(
        internal(engine, "outputs", json!({})).expect("outputs hate tributeOverride 110"),
    );
    assert_eq!(
        hate_tribute_ovr_110["player"]["Tribute"].as_f64(),
        Some(110.0),
        "persisted tributeOverride=110 must set player.Tribute to 110"
    );
    assert_eq!(
        hate_tribute_ovr_110["player"]["Life"].as_f64(),
        Some(hate_100_life),
        "persisted tributeOverride=110 must activate Calloused Marrow identically to +80 Tribute"
    );
    assert_eq!(
        hate_tribute_ovr_110["player"]["EnergyShield"].as_f64(),
        Some(hate_100_es),
        "persisted tributeOverride=110 must scale Ancient Bastion identically to +80 Tribute"
    );

    let hate_tribute_ovr_10_xml = make_xml(
        hate_jewel_clean,
        r#"<WlTimelessOverrides version="1">
				<TimelessSocket socketId="28544" family="hate" seed="12345" leader="Amanamu" tributeOverride="10"/>
			</WlTimelessOverrides>"#,
        "",
    );
    ok_result(
        internal(
            engine,
            "loadBuild",
            json!({ "xml": hate_tribute_ovr_10_xml }),
        )
        .expect("load hate tributeOverride 10"),
    );
    let hate_tribute_ovr_10 =
        ok_result(internal(engine, "outputs", json!({})).expect("outputs hate tributeOverride 10"));
    assert_eq!(
        hate_tribute_ovr_10["player"]["Tribute"].as_f64(),
        Some(10.0),
        "persisted tributeOverride=10 must lower Tribute below natural 30 even with no conqueredNotables"
    );

    // 3. Removal loss probes must evaluate against the same extraTribute-boosted baseline.
    ok_result(
        internal(engine, "loadBuild", json!({ "xml": hate_ovr_xml })).expect("reload hate ovr 30"),
    );
    let loss_at_30 = ok_result(
        internal(
            engine,
            "timelessProbe",
            json!({
                "family": "hate",
                "extraTribute": 0,
                "includeKeystones": false,
                "lossNodeIds": [13542, 33922]
            }),
        )
        .expect("timelessProbe loss at 30 tribute"),
    );
    let loss_at_110 = ok_result(
        internal(
            engine,
            "timelessProbe",
            json!({
                "family": "hate",
                "extraTribute": 80,
                "includeKeystones": false,
                "lossNodeIds": [13542, 33922]
            }),
        )
        .expect("timelessProbe loss at 110 tribute"),
    );
    let calloused_loss_30 = loss_at_30["lostEhp100"]["33922"].as_i64().unwrap_or(-1);
    let calloused_loss_110 = loss_at_110["lostEhp100"]["33922"].as_i64().unwrap_or(-1);
    let bastion_loss_30 = loss_at_30["lostEhp100"]["13542"].as_i64().unwrap_or(-1);
    let bastion_loss_110 = loss_at_110["lostEhp100"]["13542"].as_i64().unwrap_or(-1);
    assert_eq!(
        calloused_loss_30, 0,
        "Calloused Marrow is dormant at 30 Tribute so removing it loses 0 EHP"
    );
    assert!(
        calloused_loss_110 > 0,
        "Calloused Marrow activates at 110 probedTribute so removing it must lose EHP: {calloused_loss_110}"
    );
    assert!(
        bastion_loss_110 > bastion_loss_30,
        "Ancient Bastion removal loss must grow with extraTribute: at30={bastion_loss_30}, at110={bastion_loss_110}"
    );

    eprintln!(
        "[TIMELESS_LOAD_EVIDENCE] heroic DPS: {:.1} -> {:.1} | hate Tribute=30 ES: {:.0} -> {:.0}, Life={:.0} | hate Tribute=110 ES: {:.0}, Life: {:.0} -> {:.0} | lossEhp100 Calloused: {} -> {}, Bastion: {} -> {}",
        base_dps, ovr_dps, hate_base_es, hate_ovr_es, hate_ovr_life, hate_100_es, hate_ovr_life, hate_100_life, calloused_loss_30, calloused_loss_110, bastion_loss_30, bastion_loss_110
    );
}
