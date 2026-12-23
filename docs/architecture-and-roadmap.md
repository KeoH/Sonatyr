# Sonatyr — Architecture & Roadmap

## 1. Vision

**Sonatyr** (`dev.sonatyr.studio`) is the music and audio studio of **KeoH Game Suite**, positioned alongside **Spritarium**, **Animatron**, **Celari**, **Atelyr**, and **Divyr**.

It focuses first on **adaptive game music composition** (Phase 0–1), combining:

- **Score / Staff notation** evolved from `piano-tracker` (single treble/bass staff and grand staff).
- **Piano Roll & Drum Sequencer** accessible to game developers without formal notation training.
- **Adaptive Stems & Scenes** (`base`, `combat`, `boss`, `calm`) and **seamless loops** (intro + loop region with tail wrapping).
- **Future SFX Procedural Studio** (Phase 2) inside the same app, once music workflows are solid.

## 2. Game-Folder Project Layout (`.sonatyr/` + External Audio Exports)

Each game stores its editable Sonatyr source files inside a hidden `.sonatyr/` folder (mirroring `.atelyr/`), while rendered audio assets (`WAV`, `MP3`, `OGG`) live outside `.sonatyr/` in whatever folder layout the game developer prefers (for example `assets/audio/` or `content/music/`).

```text
my-game/
├── .sonatyr/
│   ├── .gitignore                  # Ignores .cache/
│   ├── project.json                # Project metadata, export_dir, default BPM/format/SoundFont
│   ├── .cache/                     # Temporary renders, waveforms (gitignored)
│   ├── songs/
│   │   └── main_theme/
│   │       ├── song.json           # BPM, meter, key, intro/loop bars, stems, scenes, tracks
│   │       └── patterns/
│   │           ├── pat_base_chords.json
│   │           └── pat_combat_lead.json
│   └── sfx/                        # Reserved for Phase 2 procedural SFX definitions
└── assets/
    └── audio/                      # Configurable via project.json -> export_dir
        └── music/
            └── main_theme/
                ├── main_theme.wav  # Or .mp3 / .ogg, or per-stem exports + manifest.json
                └── manifest.json
```

### Why Modular JSON Instead of YAML?

JSON (pretty-printed with 2-space indentation and stable field ordering) was selected over YAML for `.sonatyr/`:

1. **Zero-dependency runtime parsing in Divyr:** Python's standard library (`json`) parses `.sonatyr/` directly without pulling PyYAML into games.
2. **Fast parsing for note-heavy patterns:** Songs and patterns can hold thousands of note objects; JSON parses orders of magnitude faster than YAML in both Rust (`serde_json`) and Python.
3. **Predictable types & no coercion bugs:** YAML silently coerces keys/strings (`no`, `on`, `1.0`, sexagesimal numbers), whereas JSON preserves exact types and numbers.
4. **Clean Git diffs:** One object/file per song and per pattern keeps merge conflicts isolated and diffs readable.

## 3. Reusable Core (`crates/sonatyr-core`) & Future Direct Playback in Divyr

`crates/sonatyr-core` has **zero dependency on Tauri**. All synthesis, MIDI reading/writing, SoundFont discovery, WAV streaming, and `.sonatyr/` JSON workspace management live there.

This enables three consumers from the exact same codebase:

1. **Sonatyr Desktop App (`src-tauri`)** — interactive composition, live auditioning, and exports.
2. **Future `sonatyr-cli` / MCP Server (Phase 3)** — headless CI rendering (`render-song`, `render-stems`) and AI-assisted composition synced with Atelyr's GDD/assets.
3. **Future Direct Playback in Divyr** — because compositions are stored as clean `.sonatyr/` JSON files (480 TPQ ticks, GM programs, stems, scenes, loop bars) and `sonatyr-core` is pure Rust, Divyr can either:
   - Consume pre-exported `WAV`/`OGG`/`MP3` stems + `manifest.json` (zero extra runtime deps), **or**
   - Load `.sonatyr/` songs directly at runtime via a lightweight Rust extension (PyO3) wrapping `sonatyr-core` (for tiny game packages and dynamic real-time tempo/stem/mute manipulation).

## 4. Roadmap

### Phase 0 — Foundation *(Complete)*
- Cargo workspace (`crates/sonatyr-core` + `src-tauri`) with `jobs = 4` RAM-safe dev profile.
- Ported `audio_engine`, `soundfont`, `sf2_builder`, `wav`, and SMF `midi` modules from `piano-tracker`.
- `.sonatyr/` project manager with starter `main_theme` song and modular JSON patterns.
- Spritarium-aligned obsidian studio shell (`Angular 22` + `SCSS` + `pnpm`) with welcome screen, native Popover menubar, interactive 2-octave keyboard pad, SoundFont inspector, and test WAV export.

### Phase 1 — Music Studio MVP *(Complete)*
- Unified `Pattern` model (`480 TPQ`) editable from **Piano Roll** (with Scale Lock), **Score / Staff** (single treble/bass + grand staff ported from `piano-tracker`), and **Drum Step Sequencer** (GM Channel 10).
- Multi-track **Arrangement Timeline** with clip repeat/trim/transpose, mute/solo/volume/pan, and intro/loop bar markers.
- Live **Adaptive Stems & Scenes** mixer with smooth crossfade auditioning.
- Seamless **loop-tail wrap** offline renderer + **WAV / OGG Vorbis / MP3 / SMF MIDI / Divyr `manifest.json`** exporters.

### Phase 2 — Chiptune Synth, USB-MIDI Recording & Procedural SFX *(Complete)*
- Native Rust **Chiptune/Retro synth** (Pulse/Tri/Saw/LFSR Noise/2-op FM, ADSR, arpeggiator, bitcrusher) selectable per track alongside SoundFont `.sf2`.
- **SFX Studio** inside `.sonatyr/sfx/` with layered procedural synthesis, presets, batch variation export, and `.soundbank.json`.
- Live USB-MIDI recording with automatic bar quantization into patterns (`midir` + built-in simulator).

### Phase 3 — CLI, MCP, Atelyr, PDF & Divyr Bridge *(Complete)*
- `crates/sonatyr-cli` headless renderer & stdio **MCP server** (9 JSON-RPC 2.0 tools).
- Optional **Atelyr** `.atelyr/assets-meta.json` sync to track `Placeholder` vs `Final` audio assets while preserving unknown fields.
- Drop-in Python **Divyr** direct `.sonatyr/` playback bridge (`bridges/divyr/sonatyr_divyr.py`) with SHA-256 content-hash caching.
- Native zero-dependency vector **PDF 1.4 score export**, GitHub Actions CI/release (`release-please`), `.deb` / `.rpm` / `.AppImage`, and registration in `suite-catalog`.
