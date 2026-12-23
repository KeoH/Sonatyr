# Sonatyr ↔ Divyr Direct Playback Bridge

Drop-in Python 3.12+ module (stdlib only) that connects a game's hidden `.sonatyr/` project
directly to Divyr's `AudioManager` (`play_music_stems`, `set_music_mix`, `play_sound`).

## How it works

1. **Release mode (`prefer_direct=False`, default):** if pre-exported `manifest.json` /
   `.soundbank.json` files exist under `export_dir`, they are played immediately with zero overhead.
2. **Direct / live-dev mode (`prefer_direct=True` or missing exports):** computes a deterministic
   SHA-256 hash over the `.sonatyr/` JSON source files, calls `sonatyr-cli` on cache misses, and
   caches rendered stems/SFX under `.sonatyr/.cache/divyr/`.

## Usage inside a Divyr game

```python
from pathlib import Path
from sonatyr_divyr import SonatyrAudioBridge

bridge = SonatyrAudioBridge(
    game_root=Path(__file__).parent,
    audio_manager=game.audio,
)

# Adaptive stems + scene crossfade
bridge.play_song("main_theme", scene="calm")
bridge.set_scene("combat", fade_seconds=0.6)

# Procedural SFX soundbank (random_no_repeat, cooldown_ms, volume/pitch ranges)
bridge.play_sfx("jump")
```

## Test

```bash
make test-bridge
```
