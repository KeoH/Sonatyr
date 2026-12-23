# Sonatyr

**Local-first adaptive game music & audio studio for KeoH Game Suite** — powered by **Angular 22** (Zoneless, Signals), **Tauri 2**, and a reusable **Rust audio core (`crates/sonatyr-core`)**.

- **Bundle ID:** `dev.sonatyr.studio`
- **Package manager:** `pnpm`
- **Dev server port:** `1450`
- **Project storage:** hidden `<game-root>/.sonatyr/` directory with modular pretty-printed JSON files (Git-friendly) and user-organized audio exports outside `.sonatyr/`.

## Status: Phases 0–3 Complete

- **Phase 0 (Foundation):** Cargo workspace (`sonatyr-core` + `src-tauri`), SoundFont synthesis (`cpal` + `rustysynth`), built-in piano `.sf2`, SMF MIDI, streaming WAV export, `.sonatyr/` project layout, and Spritarium-aligned obsidian desktop shell.
- **Phase 1 (Music Studio MVP):** 480 TPQ unified pattern model, Piano Roll with scale lock & chord stamps, GM Ch.10 drum step sequencer, treble/bass/grand staff score editor, arrangement timeline, adaptive stems & scenes mixer, and seamless loop-tail wrap exporter (`WAV` / `OGG` / `MP3` / `SMF1 MIDI` / Divyr `manifest.json`).
- **Phase 2 (Chiptune, SFX & USB-MIDI):** Per-track native Rust Chiptune/FM synth, layered procedural SFX Studio with batch variation export & `.soundbank.json`, and live USB-MIDI monitoring + quantized recording via `midir` (with built-in simulator).
- **Phase 3 (CLI, MCP, Atelyr, PDF & Divyr Bridge):**
  - Headless [`sonatyr-cli`](crates/sonatyr-cli/) renderer (`init`, `inspect`, `create-song`, `render-song`, `create-sfx`, `render-sfx`, `render-all`, `atelyr-sync`) and stdio **MCP server** (9 tools over JSON-RPC 2.0).
  - Optional **Atelyr** `.atelyr/assets-meta.json` sync (`Placeholder` / `Final`) preserving unknown JSON fields.
  - Zero-dependency vector **PDF 1.4 score export** directly from the Score Staff view.
  - Stdlib-only Python **Divyr bridge** ([`bridges/divyr/sonatyr_divyr.py`](bridges/divyr/sonatyr_divyr.py)) with content-hash caching.
  - GitHub Actions CI, `release-please`, and Linux `.deb` / `.rpm` / `.AppImage` bundling.

See [`docs/architecture-and-roadmap.md`](docs/architecture-and-roadmap.md) for the full design and roadmap.

## Quick Commands

```bash
pnpm install        # Install frontend dependencies
make dev            # Launch full Tauri desktop app
make web            # Run Angular frontend only (http://localhost:1450, demo mode)
make build          # Build Angular production bundle
make build-cli      # Build headless sonatyr-cli binary
make mcp            # Run stdio MCP server (JSON-RPC 2.0)
make test           # Run Vitest + cargo test --workspace
make test-bridge    # Test Python Divyr direct .sonatyr/ bridge
make check          # Run cargo check --workspace
make bundle         # Build .deb, .rpm, and .AppImage
```

## Workspace Layout

```text
sonatyr/
├── Cargo.toml                 # Cargo workspace (sonatyr-core + sonatyr-cli + src-tauri)
├── crates/sonatyr-core/       # Tauri-independent Rust audio engine, SFX, MIDI & Atelyr sync
├── crates/sonatyr-cli/        # Headless CLI renderer & stdio MCP server (9 tools)
├── bridges/divyr/             # Stdlib Python bridge for direct .sonatyr/ playback in Divyr
├── src-tauri/                 # Tauri 2 desktop shell, machine config & IPC commands
├── src/                       # Angular 22 standalone zoneless studio UI (SCSS)
├── public/icon.svg            # Vector app icon
├── scripts/generate-icons.py  # Generates PNG/ICO desktop icons
└── docs/architecture-and-roadmap.md
```

## License

MIT © 2026 KeoH
