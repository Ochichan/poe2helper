//! `wl`: sends one command to the running Wraeclast Ledger app and prints the JSON result.

use serde::Deserialize;
use serde_json::value::RawValue;
use serde_json::{json, Map, Value};
use std::io::{self, Read, Write};
use std::process::ExitCode;
use std::time::Duration;
use std::{env, fs};
use wraeclast_ctl::{http_request, is_wraeclast_ledger, parse_endpoint, Endpoint};

const USAGE: &str = "\
wl: control a running Wraeclast Ledger app from the command line

USAGE
  wl <command> [value ...] [--name value ...] [options]

START HERE
  wl commands              List every command the app accepts, with its arguments
  wl commands build        List only commands whose name contains \"build\"
  wl state                 Summary of what the app shows now
  wl events                Recent events and the latest sequence number (lastSeq)
  wl events --since <lastSeq> --wait 30
                           Events after that number, waiting up to 30 s for the first one
  wl info                  Show where the app publishes its port, and whether it answers
  wl mcp-bridge            Run the read/simulate-only MCP server
  wl mcp-bridge --edit-build  Also allow build edits and .build exports to Downloads

ARGUMENTS
  --name value             Named argument. --socket-node-id becomes socketNodeId
  --name=value             Same
  --flag                   A name with no value sends true
  value                    Values without a name fill the command's arguments in order
  @path                    Use the contents of a file as the value. @- reads standard input
  @@text                   A literal value that starts with @
  {\"a\":1} or [1,2]         A value that is valid JSON is sent as an object or array

  PowerShell reads @ and commas as its own syntax: write \"@path\" and \"a,b\" in double quotes.
  Windows PowerShell 5.1 and cmd drop the double quotes inside a JSON value, so save the JSON
  in a UTF-8 file and pass \"@file.json\".

OPTIONS
  --wait <seconds>         Hold the request until the command has something to report (max 60)
  --compact                Print the result on one line
  --ascii                  Escape non-ASCII characters as \\uXXXX
  --json                   With `commands`: print the raw list instead of text

EXIT CODES
  0 ok   1 the app rejected the command   2 bad usage   3 the app is not reachable

The app must be running with agent control enabled (설정 → 체험 데이터 · 개발자 고급 설정 → 외부 AI 에이전트 CLI 제어).
wl controls the companion app only. It never sends input to the game.";

enum Failure {
    Usage(String),
    Unreachable(String),
    Command(String),
}

struct Options {
    wait_sec: Option<u64>,
    compact: bool,
    ascii: bool,
    json: bool,
}

struct Parsed {
    named: Map<String, Value>,
    positional: Vec<Value>,
    options: Options,
}

#[derive(Deserialize)]
struct Envelope<'a> {
    ok: bool,
    #[serde(borrow)]
    result: Option<&'a RawValue>,
    #[serde(borrow)]
    error: Option<&'a RawValue>,
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("mcp-bridge") {
        let edit_build = match &args[1..] {
            [] => false,
            [flag] if flag == "--edit-build" => true,
            [flag] if flag == "--help" || flag == "-h" => {
                println!(
                    "usage: wl mcp-bridge [--edit-build]\n\n\
                     Runs a JSON-RPC 2.0 MCP stdio bridge against the running Wraeclast Ledger desktop app.\n\
                     By default, only read/simulate tools are exposed. Pass --edit-build to also allow build authoring tools."
                );
                return ExitCode::SUCCESS;
            }
            _ => {
                eprintln!("usage: wl mcp-bridge [--edit-build]");
                return ExitCode::from(2);
            }
        };
        return match wraeclast_ctl::mcp::run_stdio_bridge(edit_build) {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("wl: MCP stdio bridge error: {err}");
                ExitCode::from(3)
            }
        };
    }
    match run(&args) {
        Ok(text) => {
            // A closed pipe (for example `wl state | head`) is not an error worth reporting.
            let _ = writeln!(io::stdout(), "{text}");
            ExitCode::SUCCESS
        }
        Err(Failure::Usage(message)) => {
            eprintln!("wl: {message}\nRun `wl help` for usage.");
            ExitCode::from(2)
        }
        Err(Failure::Unreachable(message)) => {
            eprintln!("wl: {message}");
            ExitCode::from(3)
        }
        Err(Failure::Command(message)) => {
            eprintln!("{message}");
            ExitCode::from(1)
        }
    }
}

fn run(args: &[String]) -> Result<String, Failure> {
    let Some(command) = args.first().map(String::as_str) else {
        return Ok(USAGE.to_string());
    };
    match command {
        "help" | "-h" | "--help" => return Ok(USAGE.to_string()),
        "version" | "-V" | "--version" => return Ok(format!("wl {}", env!("CARGO_PKG_VERSION"))),
        _ => {}
    }
    if command.starts_with('-') {
        return Err(Failure::Usage(format!(
            "expected a command before `{command}`"
        )));
    }

    let Parsed {
        named,
        positional,
        options,
    } = parse_arguments(&args[1..])?;
    if command == "info" {
        return info(&options);
    }

    let endpoint = read_endpoint()?;
    // Checked before the command is sent: its arguments must not go to another program that
    // happens to hold the port named in a control file left by a crashed run.
    if !is_wraeclast_ledger(&endpoint, Duration::from_secs(5)) {
        return Err(Failure::Unreachable(format!(
            "the app is not answering on 127.0.0.1:{}. Check that it is running. If it is busy, try again in a few seconds",
            endpoint.port
        )));
    }
    let list_as_text = command == "commands" && !options.json;
    let mut request = Map::new();
    request.insert("command".into(), Value::String(command.to_string()));
    request.insert("args".into(), Value::Object(named));
    request.insert("positional".into(), Value::Array(positional));
    if let Some(seconds) = options.wait_sec {
        request.insert("waitMs".into(), json!(seconds.min(60) * 1000));
    }

    let timeout = Duration::from_secs(options.wait_sec.unwrap_or(0).min(60) + 30);
    let body = Value::Object(request).to_string();
    let (status, response) = send(&endpoint, "POST", "/v1/call", &body, timeout)?;
    let envelope: Envelope = serde_json::from_str(&response).map_err(|_| {
        Failure::Unreachable(format!(
            "unexpected reply from the app (HTTP {status}). Is another program using its port?"
        ))
    })?;

    if !envelope.ok {
        let detail = envelope
            .error
            .map_or("{\"code\":\"unknown\"}", RawValue::get);
        return Err(Failure::Command(render(detail, &options)));
    }
    let result = envelope.result.map_or("null", RawValue::get);
    if list_as_text {
        return Ok(finish(format_command_list(result), &options));
    }
    Ok(render(result, &options))
}

fn parse_arguments(raw: &[String]) -> Result<Parsed, Failure> {
    let mut named = Map::new();
    let mut positional = Vec::new();
    let mut options = Options {
        wait_sec: None,
        compact: false,
        ascii: false,
        json: false,
    };

    let mut index = 0;
    while index < raw.len() {
        let token = &raw[index];
        index += 1;
        let Some(flag) = token.strip_prefix("--").filter(|name| !name.is_empty()) else {
            positional.push(read_value(token)?);
            continue;
        };

        let (name, inline_value) = match flag.split_once('=') {
            Some((name, value)) => (name, Some(value.to_string())),
            None => (flag, None),
        };
        match name {
            "compact" => options.compact = true,
            "ascii" => options.ascii = true,
            "json" => options.json = true,
            _ => {
                let value = match inline_value {
                    Some(value) => Some(value),
                    None => match raw.get(index) {
                        Some(next) if !next.starts_with("--") => {
                            index += 1;
                            Some(next.clone())
                        }
                        _ => None,
                    },
                };
                if name == "wait" {
                    let seconds = value
                        .as_deref()
                        .and_then(|v| v.parse::<u64>().ok())
                        .ok_or_else(|| {
                            Failure::Usage("--wait needs a whole number of seconds".to_string())
                        })?;
                    options.wait_sec = Some(seconds);
                } else {
                    let parsed = match value {
                        Some(value) => read_value(&value)?,
                        None => Value::Bool(true),
                    };
                    named.insert(camel_case(name), parsed);
                }
            }
        }
    }
    Ok(Parsed {
        named,
        positional,
        options,
    })
}

fn read_value(raw: &str) -> Result<Value, Failure> {
    let text = if let Some(literal) = raw.strip_prefix("@@") {
        return Ok(Value::String(format!("@{literal}")));
    } else if raw == "@-" {
        let mut buffer = String::new();
        io::stdin()
            .read_to_string(&mut buffer)
            .map_err(|err| Failure::Usage(format!("cannot read standard input: {err}")))?;
        buffer
    } else if let Some(path) = raw.strip_prefix('@') {
        fs::read_to_string(path).map_err(|err| {
            Failure::Usage(format!(
                "cannot read file `{path}`: {err}. For a literal value that starts with @, write @@"
            ))
        })?
    } else {
        raw.to_string()
    };

    // Editors add a byte order mark and a final line break that are not part of the value.
    let from_file = raw.starts_with('@');
    let text = if from_file {
        let body = text.strip_prefix('\u{feff}').unwrap_or(&text);
        body.strip_suffix('\n')
            .map(|b| b.strip_suffix('\r').unwrap_or(b))
            .unwrap_or(body)
            .to_string()
    } else {
        text
    };
    let trimmed = text.trim_start();
    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        if let Ok(parsed) = serde_json::from_str::<Value>(&text) {
            return Ok(parsed);
        }
    }
    Ok(Value::String(text))
}

fn camel_case(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    let mut upper_next = false;
    for ch in name.chars() {
        if ch == '-' {
            upper_next = true;
        } else if upper_next {
            out.extend(ch.to_uppercase());
            upper_next = false;
        } else {
            out.push(ch);
        }
    }
    out
}

fn read_endpoint() -> Result<Endpoint, Failure> {
    let not_running = "the app is not running, or agent control is turned off in its settings";
    let path = wraeclast_ctl::control_file_path()
        .ok_or_else(|| Failure::Unreachable("cannot locate the user data directory".to_string()))?;
    let raw = fs::read_to_string(&path)
        .map_err(|_| Failure::Unreachable(format!("{not_running} (no {})", path.display())))?;
    parse_endpoint(&raw)
        .ok_or_else(|| Failure::Unreachable(format!("{} has no port or token", path.display())))
}

fn send(
    endpoint: &Endpoint,
    method: &str,
    path: &str,
    body: &str,
    timeout: Duration,
) -> Result<(u16, String), Failure> {
    http_request(endpoint, method, path, body, timeout).map_err(|err| {
        Failure::Unreachable(format!(
            "the app did not complete the request on 127.0.0.1:{} ({err}). It may be busy or may have closed",
            endpoint.port
        ))
    })
}

fn info(options: &Options) -> Result<String, Failure> {
    let path = wraeclast_ctl::control_file_path();
    let endpoint = read_endpoint();
    let reachable = endpoint
        .as_ref()
        .is_ok_and(|endpoint| is_wraeclast_ledger(endpoint, Duration::from_secs(5)));
    let report = json!({
        "controlFile": path.map(|p| p.display().to_string()),
        "port": endpoint.as_ref().ok().map(|e| e.port),
        "reachable": reachable,
        "cliVersion": env!("CARGO_PKG_VERSION"),
    });
    Ok(render(&report.to_string(), options))
}

fn format_command_list(raw: &str) -> String {
    let Ok(Value::Array(commands)) = serde_json::from_str::<Value>(raw) else {
        return raw.to_string();
    };
    let text = |value: &Value, key: &str| {
        value
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    let mut out = String::new();
    let mut group = String::new();
    for command in &commands {
        let next_group = text(command, "group");
        if next_group != group {
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(&format!("{}\n", next_group.to_uppercase()));
            group = next_group;
        }
        let mut signature = text(command, "name");
        for arg in command
            .get("args")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let name = text(arg, "name");
            let choices: Vec<&str> = arg
                .get("choices")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            let kind = if choices.is_empty() {
                text(arg, "type")
            } else {
                choices.join("|")
            };
            let required = arg
                .get("required")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            signature.push_str(&if required {
                format!(" --{name} <{kind}>")
            } else {
                format!(" [--{name} <{kind}>]")
            });
        }
        out.push_str(&format!(
            "  {signature}\n      {}\n",
            text(command, "summary")
        ));
        for arg in command
            .get("args")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let help = text(arg, "help");
            if !help.is_empty() {
                out.push_str(&format!("      --{}: {help}\n", text(arg, "name")));
            }
        }
    }
    out.trim_end().to_string()
}

fn render(raw_json: &str, options: &Options) -> String {
    let text = if options.compact {
        raw_json.to_string()
    } else {
        indent_json(raw_json)
    };
    finish(text, options)
}

fn finish(text: String, options: &Options) -> String {
    if options.ascii {
        escape_non_ascii(&text)
    } else {
        text
    }
}

/// Re-indents JSON text without parsing it into a map, so keys keep the order the app sent.
fn indent_json(raw: &str) -> String {
    fn newline(out: &mut String, depth: usize) {
        out.push('\n');
        out.extend(std::iter::repeat_n("  ", depth));
    }
    let mut out = String::with_capacity(raw.len() + raw.len() / 2);
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        if in_string {
            out.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        match ch {
            '"' => {
                in_string = true;
                out.push(ch);
            }
            '{' | '[' => {
                out.push(ch);
                while chars.peek().is_some_and(|c| c.is_whitespace()) {
                    chars.next();
                }
                let close = if ch == '{' { '}' } else { ']' };
                if chars.peek() == Some(&close) {
                    out.push(close);
                    chars.next();
                } else {
                    depth += 1;
                    newline(&mut out, depth);
                }
            }
            '}' | ']' => {
                depth = depth.saturating_sub(1);
                newline(&mut out, depth);
                out.push(ch);
            }
            ',' => {
                out.push(ch);
                newline(&mut out, depth);
            }
            ':' => out.push_str(": "),
            ch if ch.is_whitespace() => {}
            _ => out.push(ch),
        }
    }
    out
}

fn escape_non_ascii(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut units = [0u16; 2];
    for ch in text.chars() {
        if ch.is_ascii() {
            out.push(ch);
        } else {
            for unit in ch.encode_utf16(&mut units) {
                out.push_str(&format!("\\u{unit:04x}"));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strings(values: &[&str]) -> Vec<String> {
        values.iter().map(|v| v.to_string()).collect()
    }

    #[test]
    fn parses_named_positional_and_option_arguments() {
        let raw = strings(&[
            "cmd-1",
            "--preset-id",
            "p1",
            "--enabled",
            "--note=a b",
            "--wait",
            "5",
            "--compact",
        ]);
        let Ok(Parsed {
            named,
            positional,
            options,
        }) = parse_arguments(&raw)
        else {
            panic!("arguments should parse");
        };
        assert_eq!(positional, vec![json!("cmd-1")]);
        assert_eq!(named.get("presetId"), Some(&json!("p1")));
        assert_eq!(named.get("enabled"), Some(&json!(true)));
        assert_eq!(named.get("note"), Some(&json!("a b")));
        assert_eq!(options.wait_sec, Some(5));
        assert!(options.compact);
        assert!(!named.contains_key("wait"));
    }

    #[test]
    fn keeps_negative_numbers_and_json_values() {
        let raw = strings(&[
            "--amount",
            "-5",
            "--patch",
            "{\"gemLevel\":21}",
            "--name",
            "@@home",
        ]);
        let Ok(Parsed { named, .. }) = parse_arguments(&raw) else {
            panic!("arguments should parse");
        };
        assert_eq!(named.get("amount"), Some(&json!("-5")));
        assert_eq!(named.get("patch"), Some(&json!({ "gemLevel": 21 })));
        assert_eq!(named.get("name"), Some(&json!("@home")));
    }

    #[test]
    fn indents_without_reordering_keys_or_touching_strings() {
        let raw = r#"{"zone":"a,b:{c}","list":[1,2],"empty":{},"n":null}"#;
        let expected = "{\n  \"zone\": \"a,b:{c}\",\n  \"list\": [\n    1,\n    2\n  ],\n  \"empty\": {},\n  \"n\": null\n}";
        assert_eq!(indent_json(raw), expected);
    }

    #[test]
    fn escapes_non_ascii_as_utf16_units() {
        assert_eq!(escape_non_ascii("a한😀"), "a\\ud55c\\ud83d\\ude00");
    }
}
