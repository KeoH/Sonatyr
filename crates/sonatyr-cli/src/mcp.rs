//! Built-in stdio Model Context Protocol (MCP) server for `sonatyr-cli mcp`.
//!
//! Speaks JSON-RPC 2.0 line-delimited over stdin/stdout with zero external MCP dependencies.

use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use sonatyr_core::models::{PatternDocument, SongDocument};

use crate::ops::{
    self, parse_atelyr_status, parse_export_format, parse_export_mode, parse_sfx_category,
    RenderSfxOptions, RenderSongOptions,
};

const DEFAULT_PROTOCOL_VERSION: &str = "2024-11-05";

/// Runs the MCP server over stdin/stdout until EOF.
pub fn run_stdio_server() -> Result<(), String> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    run_server_io(stdin.lock(), stdout.lock())
}

/// Runs the MCP server over arbitrary reader/writer streams (useful for unit tests).
pub fn run_server_io<R: BufRead, W: Write>(reader: R, mut writer: W) -> Result<(), String> {
    for line_res in reader.lines() {
        let line = line_res.map_err(|e| format!("MCP stdin read error: {e}"))?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(msg) => handle_jsonrpc_message(&msg),
            Err(err) => Some(jsonrpc_error(
                Value::Null,
                -32700,
                format!("parse error: {err}"),
            )),
        };

        if let Some(resp) = response {
            let serialized = serde_json::to_string(&resp)
                .map_err(|e| format!("MCP serialize error: {e}"))?;
            writeln!(writer, "{serialized}")
                .map_err(|e| format!("MCP stdout write error: {e}"))?;
            writer
                .flush()
                .map_err(|e| format!("MCP stdout flush error: {e}"))?;
        }
    }
    Ok(())
}

/// Processes a single JSON-RPC 2.0 message. Notifications (no `id`) return `None`.
pub fn handle_jsonrpc_message(msg: &Value) -> Option<Value> {
    let id = msg.get("id").cloned();
    let Some(method) = msg.get("method").and_then(Value::as_str) else {
        return id.map(|req_id| jsonrpc_error(req_id, -32600, "missing 'method' field".to_string()));
    };

    if id.is_none() {
        return None;
    }
    let req_id = id.unwrap();
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));

    match method {
        "initialize" => {
            let protocol_version = params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or(DEFAULT_PROTOCOL_VERSION);
            Some(jsonrpc_result(
                req_id,
                json!({
                    "protocolVersion": protocol_version,
                    "capabilities": { "tools": {} },
                    "serverInfo": {
                        "name": "sonatyr-cli",
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }),
            ))
        }
        "ping" => Some(jsonrpc_result(req_id, json!({}))),
        "tools/list" => Some(jsonrpc_result(req_id, json!({ "tools": list_tools() }))),
        "tools/call" => {
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return Some(jsonrpc_error(
                    req_id,
                    -32602,
                    "tools/call missing 'name'".to_string(),
                ));
            };
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match dispatch_tool_call(name, &arguments) {
                Ok(value) => {
                    let text = serde_json::to_string_pretty(&value).unwrap_or_else(|_| value.to_string());
                    Some(jsonrpc_result(
                        req_id,
                        json!({
                            "content": [{ "type": "text", "text": text }]
                        }),
                    ))
                }
                Err(err) => Some(jsonrpc_result(
                    req_id,
                    json!({
                        "content": [{
                            "type": "text",
                            "text": serde_json::to_string_pretty(&json!({ "error": err }))
                                .unwrap_or(err)
                        }],
                        "isError": true
                    }),
                )),
            }
        }
        other => Some(jsonrpc_error(
            req_id,
            -32601,
            format!("method not found: {other}"),
        )),
    }
}

fn jsonrpc_result(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn jsonrpc_error(id: Value, code: i32, message: String) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// Returns the MCP `tools/list` catalog with JSON Schema `inputSchema` for all 9 Sonatyr tools.
pub fn list_tools() -> Vec<Value> {
    vec![
        json!({
            "name": "sonatyr_inspect_project",
            "description": "Inspects a .sonatyr/ game workspace: config, songs, SFX, encoder capabilities, and Atelyr sync summary.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root": { "type": "string", "description": "Path to the game root directory containing .sonatyr/" }
                },
                "required": ["root"]
            }
        }),
        json!({
            "name": "sonatyr_get_song",
            "description": "Loads a full SongBundle (song.json and all patterns) from .sonatyr/songs/<slug>/.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root": { "type": "string" },
                    "slug": { "type": "string" }
                },
                "required": ["root", "slug"]
            }
        }),
        json!({
            "name": "sonatyr_create_song",
            "description": "Creates a new modular song inside .sonatyr/songs/.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root": { "type": "string" },
                    "title": { "type": "string" },
                    "bpm": { "type": "integer", "minimum": 30, "maximum": 240 }
                },
                "required": ["root", "title"]
            }
        }),
        json!({
            "name": "sonatyr_upsert_pattern",
            "description": "Creates or replaces a PatternDocument JSON inside .sonatyr/songs/<slug>/patterns/.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root": { "type": "string" },
                    "slug": { "type": "string" },
                    "pattern": { "type": "object", "description": "PatternDocument JSON" }
                },
                "required": ["root", "slug", "pattern"]
            }
        }),
        json!({
            "name": "sonatyr_update_song",
            "description": "Saves an updated SongDocument JSON inside .sonatyr/songs/<slug>/song.json.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root": { "type": "string" },
                    "song": { "type": "object", "description": "SongDocument JSON" }
                },
                "required": ["root", "song"]
            }
        }),
        json!({
            "name": "sonatyr_render_song",
            "description": "Renders a song headlessly into adaptive stems + Divyr manifest.json, full mix, or multitrack MIDI.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root": { "type": "string" },
                    "slug": { "type": "string" },
                    "mode": { "type": "string", "enum": ["adaptive_stems", "full_mix", "midi"] },
                    "format": { "type": "string", "enum": ["wav", "ogg", "mp3"] },
                    "seamless_loop": { "type": "boolean" },
                    "include_intro": { "type": "boolean" },
                    "write_manifest": { "type": "boolean" },
                    "out_subpath": { "type": "string" },
                    "out_dir": { "type": "string" },
                    "soundfont_path": { "type": "string" },
                    "atelyr_status": { "type": "string", "enum": ["placeholder", "final"] }
                },
                "required": ["root", "slug"]
            }
        }),
        json!({
            "name": "sonatyr_create_sfx",
            "description": "Creates a procedural SFX preset inside .sonatyr/sfx/.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root": { "type": "string" },
                    "category": { "type": "string", "enum": ["jump", "coin", "laser", "hit", "explosion", "powerup", "ui_click", "footstep", "door", "custom"] },
                    "name": { "type": "string" },
                    "mutate_amount": { "type": "number" }
                },
                "required": ["root", "category"]
            }
        }),
        json!({
            "name": "sonatyr_render_sfx",
            "description": "Renders a procedural SFX (single file or batch variations + Divyr .soundbank.json).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root": { "type": "string" },
                    "slug": { "type": "string" },
                    "format": { "type": "string", "enum": ["wav", "ogg", "mp3"] },
                    "batch_variations": { "type": "boolean" },
                    "write_soundbank": { "type": "boolean" },
                    "out_subpath": { "type": "string" },
                    "out_dir": { "type": "string" },
                    "atelyr_status": { "type": "string", "enum": ["placeholder", "final"] }
                },
                "required": ["root", "slug"]
            }
        }),
        json!({
            "name": "sonatyr_sync_atelyr",
            "description": "Scans the project's export_dir and updates audio asset statuses in .atelyr/assets-meta.json.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root": { "type": "string" },
                    "status": { "type": "string", "enum": ["placeholder", "final"] }
                },
                "required": ["root"]
            }
        }),
    ]
}

fn req_str<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("missing required string argument '{key}'"))
}

fn to_value<T: serde::Serialize>(val: T) -> Result<Value, String> {
    serde_json::to_value(val).map_err(|e| format!("serialization error: {e}"))
}

fn dispatch_tool_call(name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "sonatyr_inspect_project" => {
            let root = Path::new(req_str(args, "root")?);
            to_value(ops::inspect_workspace(root)?)
        }
        "sonatyr_get_song" => {
            let root = Path::new(req_str(args, "root")?);
            let slug = req_str(args, "slug")?;
            to_value(ops::get_song_bundle(root, slug)?)
        }
        "sonatyr_create_song" => {
            let root = Path::new(req_str(args, "root")?);
            let title = req_str(args, "title")?;
            let bpm = args.get("bpm").and_then(Value::as_u64).unwrap_or(120) as u32;
            to_value(ops::create_song(root, title, bpm)?)
        }
        "sonatyr_upsert_pattern" => {
            let root = Path::new(req_str(args, "root")?);
            let slug = req_str(args, "slug")?;
            let pat_val = args
                .get("pattern")
                .ok_or_else(|| "missing required object argument 'pattern'".to_string())?;
            let pattern: PatternDocument = serde_json::from_value(pat_val.clone())
                .map_err(|e| format!("invalid pattern JSON: {e}"))?;
            ops::upsert_pattern(root, slug, &pattern)?;
            Ok(json!({ "ok": true, "slug": slug, "pattern_id": pattern.id }))
        }
        "sonatyr_update_song" => {
            let root = Path::new(req_str(args, "root")?);
            let song_val = args
                .get("song")
                .ok_or_else(|| "missing required object argument 'song'".to_string())?;
            let song: SongDocument = serde_json::from_value(song_val.clone())
                .map_err(|e| format!("invalid song JSON: {e}"))?;
            ops::update_song(root, &song)?;
            Ok(json!({ "ok": true, "slug": song.slug }))
        }
        "sonatyr_render_song" => {
            let root = Path::new(req_str(args, "root")?);
            let slug = req_str(args, "slug")?;
            let mut opts = RenderSongOptions::default();
            if let Some(m) = args.get("mode").and_then(Value::as_str) {
                opts.mode = parse_export_mode(m)?;
            }
            if let Some(f) = args.get("format").and_then(Value::as_str) {
                opts.format = parse_export_format(f)?;
            }
            if let Some(b) = args.get("seamless_loop").and_then(Value::as_bool) {
                opts.seamless_loop = b;
            }
            if let Some(b) = args.get("include_intro").and_then(Value::as_bool) {
                opts.include_intro = b;
            }
            if let Some(b) = args.get("write_manifest").and_then(Value::as_bool) {
                opts.write_manifest = b;
            }
            opts.target_subpath = args.get("out_subpath").and_then(Value::as_str).map(String::from);
            opts.out_dir_override = args.get("out_dir").and_then(Value::as_str).map(String::from);
            opts.soundfont_path = args
                .get("soundfont_path")
                .and_then(Value::as_str)
                .map(PathBuf::from);
            if let Some(st) = args.get("atelyr_status").and_then(Value::as_str) {
                opts.atelyr_status = Some(parse_atelyr_status(st)?);
            }
            to_value(ops::render_song(root, slug, &opts)?)
        }
        "sonatyr_create_sfx" => {
            let root = Path::new(req_str(args, "root")?);
            let cat = parse_sfx_category(req_str(args, "category")?)?;
            let name = args.get("name").and_then(Value::as_str);
            let mutate = args.get("mutate_amount").and_then(Value::as_f64).map(|v| v as f32);
            to_value(ops::create_sfx(root, cat, name, mutate)?)
        }
        "sonatyr_render_sfx" => {
            let root = Path::new(req_str(args, "root")?);
            let slug = req_str(args, "slug")?;
            let mut opts = RenderSfxOptions::default();
            if let Some(f) = args.get("format").and_then(Value::as_str) {
                opts.format = parse_export_format(f)?;
            }
            if let Some(b) = args.get("batch_variations").and_then(Value::as_bool) {
                opts.batch_variations = b;
            }
            if let Some(b) = args.get("write_soundbank").and_then(Value::as_bool) {
                opts.write_soundbank = b;
            }
            opts.target_subpath = args.get("out_subpath").and_then(Value::as_str).map(String::from);
            opts.out_dir_override = args.get("out_dir").and_then(Value::as_str).map(String::from);
            if let Some(st) = args.get("atelyr_status").and_then(Value::as_str) {
                opts.atelyr_status = Some(parse_atelyr_status(st)?);
            }
            to_value(ops::render_sfx(root, slug, &opts)?)
        }
        "sonatyr_sync_atelyr" => {
            let root = Path::new(req_str(args, "root")?);
            let status = match args.get("status").and_then(Value::as_str) {
                Some(s) => parse_atelyr_status(s)?,
                None => sonatyr_core::models::AtelyrAssetStatus::Final,
            };
            to_value(ops::sync_atelyr(root, status)?)
        }
        other => Err(format!("unknown tool: {other}")),
    }
}
