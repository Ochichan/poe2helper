//! Standalone stdio MCP JSON-RPC 2.0 server (`wl mcp-bridge`).
//!
//! Proxies curated PoE 2 tools, adding build edits and Downloads export in --edit-build mode.
//! It forwards ai.tool.list and ai.tool.exec to the running Wraeclast Ledger app via its local
//! authenticated AgentControl endpoint.

use crate::{http_request, is_wraeclast_ledger, parse_endpoint, Endpoint};
use serde_json::{json, Value};
use std::fs;
use std::io::{self, BufRead, Write};
use std::time::Duration;

const MCP_PROTOCOL_VERSION: &str = "2025-03-26";

pub const ALLOWED_MCP_TOOLS: &[&str] = &[
    "query_craft_db",
    "simulate_craft_plan",
    "analyze_craft_guide",
    "get_calcs_breakdown",
    "rank_passive_nodes",
    "search_passive_nodes",
    "optimize_weapon_set_passives",
    "search_gems_and_gear",
    "evaluate_all_skills",
    "optimize_support_links",
    "optimize_build_search",
    "discover_unique_synergies",
    "audit_build_why",
    "plan_equipment_shopping",
    "compute_trade_weights",
    "optimize_listing_combinations",
    "compare_item_text",
    "generate_vendor_regex",
    "generate_build_filter_preview",
    "advise_waystone_regex",
    "evaluate_craft_program",
    "simulate_party_synergy",
    "analyze_timeless_socket",
    "search_poe2_knowledge",
    "propose_build_changes",
    "render_a2ui_surface",
];

pub fn is_allowed_mcp_tool(name: &str) -> bool {
    ALLOWED_MCP_TOOLS.contains(&name)
}

pub const BUILD_AUTHORING_TOOLS: &[&str] = &[
    "list_build_actions",
    "run_build_action",
    "export_build_guides",
];

pub fn is_allowed_chat_tool(name: &str) -> bool {
    is_allowed_mcp_tool(name) || BUILD_AUTHORING_TOOLS.contains(&name)
}

fn read_control_endpoint() -> Result<Endpoint, String> {
    let path = crate::control_file_path()
        .ok_or_else(|| "cannot locate Wraeclast Ledger user data directory".to_string())?;
    let raw = fs::read_to_string(&path).map_err(|_| {
        format!(
            "Wraeclast Ledger is not running or agent control is disabled (missing {})",
            path.display()
        )
    })?;
    parse_endpoint(&raw).ok_or_else(|| format!("{} has no valid port/token", path.display()))
}

fn call_agent_command(command: &str, args: Value) -> Result<Value, String> {
    let endpoint = read_control_endpoint()?;
    if !is_wraeclast_ledger(&endpoint, Duration::from_secs(3)) {
        return Err(format!(
            "Wraeclast Ledger did not respond on 127.0.0.1:{}",
            endpoint.port
        ));
    }
    let body = json!({
        "command": command,
        "args": args,
        "positional": [],
    })
    .to_string();
    let (status, reply) = http_request(
        &endpoint,
        "POST",
        "/v1/call",
        &body,
        Duration::from_secs(25),
    )
    .map_err(|e| format!("failed to contact Wraeclast Ledger: {e}"))?;
    if status != 200 {
        if let Ok(parsed_err) = serde_json::from_str::<Value>(&reply) {
            if let Some(msg) = parsed_err
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
            {
                return Err(format!("Wraeclast Ledger HTTP {status}: {msg}"));
            }
        }
        return Err(format!("Wraeclast Ledger returned HTTP {status}"));
    }
    let parsed: Value =
        serde_json::from_str(&reply).map_err(|e| format!("malformed app JSON reply: {e}"))?;
    if parsed.get("ok").and_then(Value::as_bool) != Some(true) {
        let msg = parsed
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("command failed");
        return Err(msg.to_string());
    }
    Ok(parsed.get("result").cloned().unwrap_or(Value::Null))
}

/// Processes a single JSON-RPC 2.0 MCP line using an injectable command executor for testing.
pub fn handle_mcp_line_with<F>(line: &str, exec_cmd: F) -> Option<Value>
where
    F: FnMut(&str, Value) -> Result<Value, String>,
{
    handle_mcp_line(line, false, exec_cmd)
}

fn handle_mcp_line<F>(line: &str, edit_build: bool, mut exec_cmd: F) -> Option<Value>
where
    F: FnMut(&str, Value) -> Result<Value, String>,
{
    let allowed = if edit_build {
        is_allowed_chat_tool
    } else {
        is_allowed_mcp_tool
    };
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    let msg: Value = match serde_json::from_str(trimmed) {
        Ok(v) => v,
        Err(_) => {
            return Some(json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": { "code": -32700, "message": "Parse error" }
            }));
        }
    };

    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let id = msg.get("id").cloned();
    if method.starts_with("notifications/") || id.is_none() {
        return None;
    }
    let id_val = id.unwrap_or(Value::Null);

    let reply = match method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": id_val,
            "result": {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": { "tools": {} },
                "serverInfo": {
                    "name": "wraeclast-poe2",
                    "version": env!("CARGO_PKG_VERSION")
                }
            }
        }),
        "ping" => json!({
            "jsonrpc": "2.0",
            "id": id_val,
            "result": {}
        }),
        "tools/list" => match exec_cmd("ai.tool.list", json!({})) {
            Ok(res) => {
                let raw_tools = res
                    .get("tools")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let mcp_tools: Vec<Value> = raw_tools
                    .into_iter()
                    .filter(|t| {
                        t.get("name")
                            .and_then(Value::as_str)
                            .is_some_and(allowed)
                    })
                    .map(|t| {
                        json!({
                            "name": t.get("name").cloned().unwrap_or(Value::Null),
                            "description": t.get("description").cloned().unwrap_or(json!("")),
                            "inputSchema": t.get("parameters").cloned().unwrap_or_else(|| json!({ "type": "object", "properties": {} })),
                        })
                    })
                    .collect();
                json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": { "tools": mcp_tools }
                })
            }
            Err(err) => json!({
                "jsonrpc": "2.0",
                "id": id_val,
                "error": { "code": -32000, "message": err }
            }),
        },
        "tools/call" => {
            let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));
            let tool_name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            if !allowed(tool_name) {
                let reason = if !edit_build && BUILD_AUTHORING_TOOLS.contains(&tool_name) {
                    format!(
                        "Tool '{tool_name}' requires build-authoring mode; start the bridge with `wl mcp-bridge --edit-build`"
                    )
                } else if edit_build {
                    format!("Tool not allowed in Wraeclast MCP bridge: {tool_name}")
                } else {
                    format!("Tool not allowed in Wraeclast read/simulate MCP bridge: {tool_name}")
                };
                json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "error": {
                        "code": -32601,
                        "message": reason
                    }
                })
            } else {
                match exec_cmd(
                    "ai.tool.exec",
                    json!({ "name": tool_name, "args": arguments }),
                ) {
                    Ok(res) => {
                        let is_error = res.get("ok").and_then(Value::as_bool) == Some(false);
                        json!({
                            "jsonrpc": "2.0",
                            "id": id_val,
                            "result": {
                                "content": [{ "type": "text", "text": res.to_string() }],
                                "isError": is_error
                            }
                        })
                    }
                    Err(err) => json!({
                        "jsonrpc": "2.0",
                        "id": id_val,
                        "result": {
                            "content": [{ "type": "text", "text": json!({ "ok": false, "error": err }).to_string() }],
                            "isError": true
                        }
                    }),
                }
            }
        }
        other => json!({
            "jsonrpc": "2.0",
            "id": id_val,
            "error": { "code": -32601, "message": format!("Method not found: {other}") }
        }),
    };
    Some(reply)
}

/// Runs the newline-delimited JSON-RPC 2.0 MCP server over stdin/stdout until EOF.
pub fn run_stdio_bridge(edit_build: bool) -> io::Result<()> {
    let stdin = io::stdin();
    let mut stdout = io::stdout().lock();
    for line_res in stdin.lock().lines() {
        let line = line_res?;
        if let Some(reply) = handle_mcp_line(&line, edit_build, call_agent_command) {
            writeln!(stdout, "{reply}")?;
            stdout.flush()?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authoring_requires_explicit_stdio_mode_even_when_advertised() {
        for tool in BUILD_AUTHORING_TOOLS {
            let args =
                json!({"id":1, "method":"tools/call", "params":{"name":tool,"arguments":{}}})
                    .to_string();
            assert!(
                handle_mcp_line(&args, false, |_, _| panic!("read-only call forwarded"))
                    .unwrap()
                    .get("error")
                    .is_some()
            );
            let reply = handle_mcp_line(&args, true, |command, data| {
                assert_eq!(command, "ai.tool.exec");
                assert_eq!(data["name"], *tool);
                Ok(json!({"ok":true,"data":{}}))
            })
            .unwrap();
            assert!(reply.get("result").is_some());
        }
        assert!(!is_allowed_chat_tool("ai.auth.probe"));
        assert!(!is_allowed_chat_tool("build.guide.dir.set"));
    }

    #[test]
    fn mcp_stdio_handles_initialize_tools_list_filtering_and_allowlist_guard() {
        let init = handle_mcp_line_with(
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#,
            |_, _| unreachable!(),
        )
        .unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], "wraeclast-poe2");

        assert!(handle_mcp_line_with(
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
            |_, _| unreachable!(),
        )
        .is_none());

        let list = handle_mcp_line_with(
            r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#,
            |cmd, _| {
                assert_eq!(cmd, "ai.tool.list");
                Ok(json!({
                    "tools": [
                        { "name": "get_calcs_breakdown", "description": "Calcs", "parameters": { "type": "object" } },
                        { "name": "build.tree.reset", "description": "Dangerous", "parameters": { "type": "object" } }
                    ]
                }))
            },
        )
        .unwrap();
        let arr = list["result"]["tools"].as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["name"], "get_calcs_breakdown");

        let blocked = handle_mcp_line_with(
            r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"Bash","arguments":{}}}"#,
            |_, _| unreachable!(),
        )
        .unwrap();
        assert_eq!(blocked["error"]["code"], -32601);

        let called = handle_mcp_line_with(
            r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"rank_passive_nodes","arguments":{"metric":"dps"}}}"#,
            |cmd, args| {
                assert_eq!(cmd, "ai.tool.exec");
                assert_eq!(args["name"], "rank_passive_nodes");
                assert_eq!(args["args"]["metric"], "dps");
                Ok(json!({ "ok": true, "summaryKo": "상위 노드", "data": { "nodes": [] } }))
            },
        )
        .unwrap();
        assert_eq!(called["result"]["isError"], false);
        assert!(called["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("상위 노드"));
    }
}
