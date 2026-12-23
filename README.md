# Sonatyr

**Local-first adaptive game music & audio studio for KeoH Game Suite** — powered by **Angular 22** (Zoneless, Signals), **Tauri 2**, and a reusable **Rust audio core (`crates/sonatyr-core`)**.

- **Bundle ID:** `dev.sonatyr.studio`
- **Package manager:** `pnpm`
- **Dev server port:** `1450`
- **Project storage:** hidden `<game-root>/.sonatyr/` directory with modular pretty-printed JSON files (Git-friendly) and user-organized audio exports outside `.sonatyr/`.

## Status: Phase 0 (Foundation)

Phase 0 establishes:

1. Cargo workspace (`crates/sonatyr-core` + `src-tauri`) with zero Tauri coupling inside `sonatyr-core`.
2. Ported real-time SoundFont synthesis (`cpal` + `rustysynth`), built-in fallback piano `.sf2`, system SoundFont discovery, SMF MIDI read/write, and streaming 16-bit PCM WAV export.
3. `.sonatyr/` hidden project manager with starter adaptive song (`main_theme`, stems `base` and `combat`, starter patterns).
4. Spritarium-grade obsidian desktop studio shell with frameless custom titlebar, native Popover menubar, welcome screen, interactive 2-octave audio test pad, SoundFont inspector, and game project path configuration.

See [`docs/architecture-and-roadmap.md`](docs/architecture-and-roadmap.md) for the full design and Phases 0–3 roadmap.

## Quick Commands

```bash
pnpm install        # Install frontend dependencies
make dev            # Launch full Tauri desktop app
make web            # Run Angular frontend only (http://localhost:1450, demo mode)
make test           # Run Vitest + cargo test --workspace
make build          # Build Angular production bundle
make check          # Run cargo check --workspace
make bundle         # Build .deb, .rpm, and .AppImage
```

## Workspace Layout

```text
sonatyr/
├── Cargo.toml                 # Cargo workspace (sonatyr-core + src-tauri)
├── crates/sonatyr-core/       # Tauri-independent Rust audio engine & .sonatyr/ JSON model
├── src-tauri/                 # Tauri 2 desktop shell, machine config & IPC commands
├── src/                       # Angular 22 standalone zoneless studio UI (SCSS)
├── public/icon.svg            # Vector app icon
├── scripts/generate-icons.py  # Generates PNG/ICO desktop icons
└── docs/architecture-and-roadmap.md
```

## License

MIT © 2026 KeoH
