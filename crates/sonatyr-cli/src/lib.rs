//! `sonatyr-cli` library entrypoint: headless `.sonatyr/` CLI parser and stdio MCP server.

pub mod mcp;
pub mod ops;

use std::path::{Path, PathBuf};

use serde::Serialize;
use sonatyr_core::models::AtelyrAssetStatus;

use crate::ops::{
    parse_atelyr_status, parse_export_format, parse_export_mode, parse_sfx_category,
    RenderSfxOptions, RenderSongOptions,
};

const HELP_TEXT: &str = "\
sonatyr-cli — Headless renderer & stdio MCP server for Sonatyr (.sonatyr/ projects)

USAGE:
  sonatyr-cli init <root> [--name <n>] [--export-dir <d>] [--no-starter]
  sonatyr-cli inspect <root>
  sonatyr-cli create-song <root> <title> [--bpm <n>]
  sonatyr-cli render-song <root> <slug> [--mode adaptive_stems|full_mix|midi] [--format wav|ogg|mp3]
      [--soundfont <p>] [--out-subpath <s>] [--out-dir <rel>]
      [--no-seamless-loop] [--no-intro] [--no-manifest] [--sync-atelyr placeholder|final]
  sonatyr-cli create-sfx <root> <category> [--name <n>] [--mutate <amt>]
  sonatyr-cli render-sfx <root> <slug> [--format wav|ogg|mp3] [--batch] [--no-soundbank]
      [--out-subpath <s>] [--out-dir <rel>] [--sync-atelyr placeholder|final]
  sonatyr-cli render-all <root> [--mode ...] [--format ...] [--soundfont <p>]
      [--batch-sfx] [--sync-atelyr placeholder|final]
  sonatyr-cli atelyr-sync <root> [--status placeholder|final]
  sonatyr-cli mcp
  sonatyr-cli --help | --version
";

fn to_json_string<T: Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string_pretty(value).map_err(|e| format!("JSON output error: {e}"))
}

fn next_arg<'a>(args: &'a [String], i: &mut usize, flag: &str) -> Result<&'a str, String> {
    *i += 1;
    args.get(*i)
        .map(String::as_str)
        .ok_or_else(|| format!("flag '{flag}' requires a value"))
}

/// Executes CLI arguments and returns optional stdout output.
pub fn run_args(args: &[String]) -> Result<Option<String>, String> {
    let Some(cmd) = args.first().map(String::as_str) else {
        return Ok(Some(HELP_TEXT.to_string()));
    };

    match cmd {
        "-h" | "--help" | "help" => Ok(Some(HELP_TEXT.to_string())),
        "-V" | "--version" | "version" => {
            Ok(Some(format!("sonatyr-cli {}", env!("CARGO_PKG_VERSION"))))
        }
        "mcp" => {
            mcp::run_stdio_server()?;
            Ok(None)
        }
        "init" => {
            let root = args
                .get(1)
                .ok_or_else(|| "init requires <root>".to_string())?;
            let mut name: Option<String> = None;
            let mut export_dir: Option<String> = None;
            let mut starter = true;
            let mut i = 2;
            while i < args.len() {
                match args[i].as_str() {
                    "--name" => name = Some(next_arg(args, &mut i, "--name")?.to_string()),
                    "--export-dir" => {
                        export_dir = Some(next_arg(args, &mut i, "--export-dir")?.to_string())
                    }
                    "--no-starter" => starter = false,
                    other => return Err(format!("unknown flag for init: {other}")),
                }
                i += 1;
            }
            let out = ops::init_workspace(
                Path::new(root),
                name.as_deref(),
                export_dir.as_deref(),
                starter,
            )?;
            Ok(Some(to_json_string(&out)?))
        }
        "inspect" => {
            let root = args
                .get(1)
                .ok_or_else(|| "inspect requires <root>".to_string())?;
            let out = ops::inspect_workspace(Path::new(root))?;
            Ok(Some(to_json_string(&out)?))
        }
        "create-song" => {
            let root = args
                .get(1)
                .ok_or_else(|| "create-song requires <root> <title>".to_string())?;
            let title = args
                .get(2)
                .ok_or_else(|| "create-song requires <title>".to_string())?;
            let mut bpm = 120u32;
            let mut i = 3;
            while i < args.len() {
                match args[i].as_str() {
                    "--bpm" => {
                        bpm = next_arg(args, &mut i, "--bpm")?
                            .parse::<u32>()
                            .map_err(|_| "--bpm must be an integer".to_string())?;
                    }
                    other => return Err(format!("unknown flag for create-song: {other}")),
                }
                i += 1;
            }
            let out = ops::create_song(Path::new(root), title, bpm)?;
            Ok(Some(to_json_string(&out)?))
        }
        "render-song" => {
            let root = args
                .get(1)
                .ok_or_else(|| "render-song requires <root> <slug>".to_string())?;
            let slug = args
                .get(2)
                .ok_or_else(|| "render-song requires <slug>".to_string())?;
            let mut opts = RenderSongOptions::default();
            let mut i = 3;
            while i < args.len() {
                match args[i].as_str() {
                    "--mode" => opts.mode = parse_export_mode(next_arg(args, &mut i, "--mode")?)?,
                    "--format" => {
                        opts.format = parse_export_format(next_arg(args, &mut i, "--format")?)?
                    }
                    "--soundfont" => {
                        opts.soundfont_path =
                            Some(PathBuf::from(next_arg(args, &mut i, "--soundfont")?))
                    }
                    "--out-subpath" => {
                        opts.target_subpath =
                            Some(next_arg(args, &mut i, "--out-subpath")?.to_string())
                    }
                    "--out-dir" => {
                        opts.out_dir_override =
                            Some(next_arg(args, &mut i, "--out-dir")?.to_string())
                    }
                    "--no-seamless-loop" => opts.seamless_loop = false,
                    "--no-intro" => opts.include_intro = false,
                    "--no-manifest" => opts.write_manifest = false,
                    "--sync-atelyr" => {
                        opts.atelyr_status =
                            Some(parse_atelyr_status(next_arg(args, &mut i, "--sync-atelyr")?)?)
                    }
                    other => return Err(format!("unknown flag for render-song: {other}")),
                }
                i += 1;
            }
            let out = ops::render_song(Path::new(root), slug, &opts)?;
            Ok(Some(to_json_string(&out)?))
        }
        "create-sfx" => {
            let root = args
                .get(1)
                .ok_or_else(|| "create-sfx requires <root> <category>".to_string())?;
            let cat = parse_sfx_category(
                args.get(2)
                    .ok_or_else(|| "create-sfx requires <category>".to_string())?,
            )?;
            let mut name: Option<String> = None;
            let mut mutate: Option<f32> = None;
            let mut i = 3;
            while i < args.len() {
                match args[i].as_str() {
                    "--name" => name = Some(next_arg(args, &mut i, "--name")?.to_string()),
                    "--mutate" => {
                        mutate = Some(
                            next_arg(args, &mut i, "--mutate")?
                                .parse::<f32>()
                                .map_err(|_| "--mutate must be a number".to_string())?,
                        );
                    }
                    other => return Err(format!("unknown flag for create-sfx: {other}")),
                }
                i += 1;
            }
            let out = ops::create_sfx(Path::new(root), cat, name.as_deref(), mutate)?;
            Ok(Some(to_json_string(&out)?))
        }
        "render-sfx" => {
            let root = args
                .get(1)
                .ok_or_else(|| "render-sfx requires <root> <slug>".to_string())?;
            let slug = args
                .get(2)
                .ok_or_else(|| "render-sfx requires <slug>".to_string())?;
            let mut opts = RenderSfxOptions::default();
            let mut i = 3;
            while i < args.len() {
                match args[i].as_str() {
                    "--format" => {
                        opts.format = parse_export_format(next_arg(args, &mut i, "--format")?)?
                    }
                    "--batch" => opts.batch_variations = true,
                    "--no-soundbank" => opts.write_soundbank = false,
                    "--out-subpath" => {
                        opts.target_subpath =
                            Some(next_arg(args, &mut i, "--out-subpath")?.to_string())
                    }
                    "--out-dir" => {
                        opts.out_dir_override =
                            Some(next_arg(args, &mut i, "--out-dir")?.to_string())
                    }
                    "--sync-atelyr" => {
                        opts.atelyr_status =
                            Some(parse_atelyr_status(next_arg(args, &mut i, "--sync-atelyr")?)?)
                    }
                    other => return Err(format!("unknown flag for render-sfx: {other}")),
                }
                i += 1;
            }
            let out = ops::render_sfx(Path::new(root), slug, &opts)?;
            Ok(Some(to_json_string(&out)?))
        }
        "render-all" => {
            let root = args
                .get(1)
                .ok_or_else(|| "render-all requires <root>".to_string())?;
            let mut song_opts = RenderSongOptions::default();
            let mut sfx_opts = RenderSfxOptions::default();
            let mut i = 2;
            while i < args.len() {
                match args[i].as_str() {
                    "--mode" => {
                        song_opts.mode = parse_export_mode(next_arg(args, &mut i, "--mode")?)?
                    }
                    "--format" => {
                        let fmt = parse_export_format(next_arg(args, &mut i, "--format")?)?;
                        song_opts.format = fmt;
                        sfx_opts.format = fmt;
                    }
                    "--soundfont" => {
                        song_opts.soundfont_path =
                            Some(PathBuf::from(next_arg(args, &mut i, "--soundfont")?))
                    }
                    "--batch-sfx" => sfx_opts.batch_variations = true,
                    "--sync-atelyr" => {
                        let st = parse_atelyr_status(next_arg(args, &mut i, "--sync-atelyr")?)?;
                        song_opts.atelyr_status = Some(st);
                        sfx_opts.atelyr_status = Some(st);
                    }
                    other => return Err(format!("unknown flag for render-all: {other}")),
                }
                i += 1;
            }
            let out = ops::render_all(Path::new(root), &song_opts, &sfx_opts)?;
            Ok(Some(to_json_string(&out)?))
        }
        "atelyr-sync" => {
            let root = args
                .get(1)
                .ok_or_else(|| "atelyr-sync requires <root>".to_string())?;
            let mut status = AtelyrAssetStatus::Final;
            let mut i = 2;
            while i < args.len() {
                match args[i].as_str() {
                    "--status" => {
                        status = parse_atelyr_status(next_arg(args, &mut i, "--status")?)?
                    }
                    other => return Err(format!("unknown flag for atelyr-sync: {other}")),
                }
                i += 1;
            }
            let out = ops::sync_atelyr(Path::new(root), status)?;
            Ok(Some(to_json_string(&out)?))
        }
        other => Err(format!("unknown command '{other}'. Run --help for usage.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn cli_end_to_end_init_inspect_render_and_atelyr_sync() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        std::fs::create_dir_all(dir.path().join(".atelyr")).unwrap();

        let init_out = run_args(&args(&["init", root, "--name", "Starfall"])).unwrap().unwrap();
        let init_json: Value = serde_json::from_str(&init_out).unwrap();
        assert_eq!(init_json["config"]["name"], "Starfall");

        let inspect_out = run_args(&args(&["inspect", root])).unwrap().unwrap();
        let inspect_json: Value = serde_json::from_str(&inspect_out).unwrap();
        assert_eq!(inspect_json["songs"].as_array().unwrap().len(), 1);
        assert_eq!(inspect_json["atelyr"]["has_atelyr"], true);

        let song_out = run_args(&args(&[
            "render-song",
            root,
            "main_theme",
            "--mode",
            "adaptive_stems",
            "--format",
            "wav",
            "--sync-atelyr",
            "placeholder",
        ]))
        .unwrap()
        .unwrap();
        let song_json: Value = serde_json::from_str(&song_out).unwrap();
        assert_eq!(song_json["result"]["files"].as_array().unwrap().len(), 2);
        assert!(song_json["result"]["manifest_path"].is_string());
        assert!(song_json["atelyr_updated"].as_u64().unwrap() >= 2);

        let sfx_out = run_args(&args(&["create-sfx", root, "jump", "--name", "Hero Jump"]))
            .unwrap()
            .unwrap();
        let sfx_json: Value = serde_json::from_str(&sfx_out).unwrap();
        let slug = sfx_json["slug"].as_str().unwrap();

        let sfx_render = run_args(&args(&["render-sfx", root, slug, "--batch"]))
            .unwrap()
            .unwrap();
        let sfx_r_json: Value = serde_json::from_str(&sfx_render).unwrap();
        assert!(sfx_r_json["result"]["files"].as_array().unwrap().len() >= 2);
        assert!(sfx_r_json["result"]["soundbank_path"].is_string());

        let all_out = run_args(&args(&["render-all", root, "--sync-atelyr", "final"]))
            .unwrap()
            .unwrap();
        let all_json: Value = serde_json::from_str(&all_out).unwrap();
        assert_eq!(all_json["songs"].as_array().unwrap().len(), 1);
        assert_eq!(all_json["sfx"].as_array().unwrap().len(), 1);

        let sync_out = run_args(&args(&["atelyr-sync", root, "--status", "final"]))
            .unwrap()
            .unwrap();
        let sync_json: Value = serde_json::from_str(&sync_out).unwrap();
        assert!(sync_json["summary"]["final_count"].as_u64().unwrap() >= 4);
    }

    #[test]
    fn mcp_stdio_roundtrip_and_errors() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        run_args(&args(&["init", root, "--name", "McpGame"])).unwrap();

        let messages = vec![
            json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2024-11-05" } }),
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }), // notification -> no reply
            json!({ "jsonrpc": "2.0", "id": 2, "method": "ping" }),
            json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list" }),
            json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": { "name": "sonatyr_inspect_project", "arguments": { "root": root } } }),
            json!({ "jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": { "name": "sonatyr_create_song", "arguments": { "root": root, "title": "Boss Theme", "bpm": 140 } } }),
            json!({ "jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {
                "name": "sonatyr_upsert_pattern",
                "arguments": {
                    "root": root,
                    "slug": "boss_theme",
                    "pattern": {
                        "schema_version": 1,
                        "id": "pat_boss",
                        "name": "Boss Motif",
                        "bars": 1,
                        "clef": "treble",
                        "notes": [{ "id": "n1", "tick": 0, "duration": 480, "key": 60, "velocity": 100, "voice": 0, "accidental": null, "tie_next": false, "arpeggio": false }]
                    }
                }
            }}),
            json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": { "name": "sonatyr_render_song", "arguments": { "root": root, "slug": "main_theme", "out_dir": ".sonatyr/.cache/mcp_out" } } }),
            json!({ "jsonrpc": "2.0", "id": 8, "method": "tools/call", "params": { "name": "sonatyr_create_sfx", "arguments": { "root": root, "category": "coin", "name": "Gold Coin" } } }),
            json!({ "jsonrpc": "2.0", "id": 9, "method": "tools/call", "params": { "name": "sonatyr_render_sfx", "arguments": { "root": root, "slug": "gold_coin", "batch_variations": true } } }),
            json!({ "jsonrpc": "2.0", "id": 10, "method": "tools/call", "params": { "name": "nonexistent_tool", "arguments": {} } }),
        ];

        let mut input = String::new();
        for m in &messages {
            input.push_str(&serde_json::to_string(m).unwrap());
            input.push('\n');
        }
        let mut output = Vec::new();
        mcp::run_server_io(input.as_bytes(), &mut output).unwrap();

        let lines: Vec<Value> = String::from_utf8(output)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        // Notification (no id) produces no response -> 10 responses for 11 messages.
        assert_eq!(lines.len(), 10);
        assert_eq!(lines[0]["result"]["serverInfo"]["name"], "sonatyr-cli");
        assert_eq!(lines[1]["id"], 2);
        assert_eq!(lines[2]["result"]["tools"].as_array().unwrap().len(), 9);
        assert!(lines[3]["result"]["isError"].is_null());
        assert!(lines[4]["result"]["isError"].is_null());
        assert!(lines[5]["result"]["isError"].is_null());
        assert!(lines[6]["result"]["isError"].is_null());
        assert!(dir.path().join(".sonatyr/.cache/mcp_out/manifest.json").is_file());
        assert!(lines[7]["result"]["isError"].is_null());
        assert!(lines[8]["result"]["isError"].is_null());
        assert_eq!(lines[9]["result"]["isError"], true);
    }
}
