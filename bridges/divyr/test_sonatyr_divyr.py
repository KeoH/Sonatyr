from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from typing import Any

BRIDGE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BRIDGE_DIR.parents[1]
CLI_BIN = REPO_ROOT / "target" / "debug" / "sonatyr-cli"

if str(BRIDGE_DIR) not in sys.path:
    sys.path.insert(0, str(BRIDGE_DIR))

from sonatyr_divyr import SonatyrAudioBridge, SonatyrProject  # noqa: E402


class MockDivyrAudioManager:
    """Matches the public API of `divyr/engine/divyr/audio.py`."""

    def __init__(self) -> None:
        self.stem_calls: list[tuple[dict[str, Path], dict[str, float], int]] = []
        self.mix_calls: list[tuple[dict[str, float], float]] = []
        self.sound_calls: list[tuple[Path, float, float, float]] = []

    def play_music_stems(
        self,
        stems: dict[str, str | Path],
        *,
        volumes: dict[str, float] | None = None,
        loops: int = -1,
    ) -> bool:
        self.stem_calls.append(
            ({k: Path(v) for k, v in stems.items()}, dict(volumes or {}), loops)
        )
        return True

    def set_music_mix(self, mix: dict[str, float], *, fade_seconds: float = 0.5) -> None:
        self.mix_calls.append((dict(mix), fade_seconds))

    def play_sound(
        self,
        sound_or_path: Path | str,
        volume: float = 1.0,
        pan: float = 0.0,
        loops: int = 0,
        *,
        pitch: float = 1.0,
        **_: Any,
    ) -> str:
        p = Path(sound_or_path)
        self.sound_calls.append((p, volume, pan, pitch))
        return p.name


class SonatyrDivyrBridgeTests(unittest.TestCase):
    def test_pre_exported_manifest_and_scene_crossfade(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".sonatyr" / "songs" / "forest").mkdir(parents=True)
            (root / ".sonatyr" / "project.json").write_text(
                json.dumps({"export_dir": "assets/audio"}), encoding="utf-8"
            )
            (root / ".sonatyr" / "songs" / "forest" / "song.json").write_text(
                json.dumps({"slug": "forest", "export_subpath": "music/forest"}),
                encoding="utf-8",
            )
            out_dir = root / "assets" / "audio" / "music" / "forest"
            out_dir.mkdir(parents=True)
            (out_dir / "base.wav").write_bytes(b"RIFF")
            (out_dir / "combat.wav").write_bytes(b"RIFF")
            (out_dir / "manifest.json").write_text(
                json.dumps(
                    {
                        "name": "forest",
                        "stems": {"base": "base.wav", "combat": "combat.wav"},
                        "scenes": {
                            "calm": {"base": 1.0, "combat": 0.0},
                            "battle": {"base": 1.0, "combat": 0.85},
                        },
                    }
                ),
                encoding="utf-8",
            )

            audio = MockDivyrAudioManager()
            bridge = SonatyrAudioBridge(root, audio, cli_bin=None)
            bridge.play_song("forest", scene="calm")
            self.assertEqual(len(audio.stem_calls), 1)
            stems, vols, loops = audio.stem_calls[0]
            self.assertEqual(set(stems.keys()), {"base", "combat"})
            self.assertEqual(vols, {"base": 1.0, "combat": 0.0})
            self.assertEqual(loops, -1)

            self.assertTrue(bridge.set_scene("battle", fade_seconds=0.8))
            self.assertEqual(audio.mix_calls[0], ({"base": 1.0, "combat": 0.85}, 0.8))
            self.assertFalse(bridge.set_scene("missing"))

    def test_soundbank_random_no_repeat_and_cooldown(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".sonatyr" / "sfx").mkdir(parents=True)
            (root / ".sonatyr" / "project.json").write_text(
                json.dumps({"export_dir": "assets/audio"}), encoding="utf-8"
            )
            (root / ".sonatyr" / "sfx" / "step.sfx.json").write_text(
                json.dumps({"slug": "step", "export_subpath": "sfx/step"}), encoding="utf-8"
            )
            out_dir = root / "assets" / "audio" / "sfx" / "step"
            out_dir.mkdir(parents=True)
            names = ["step_01.wav", "step_02.wav"]
            for n in names:
                (out_dir / n).write_bytes(b"RIFF")
            (out_dir / "step.soundbank.json").write_text(
                json.dumps(
                    {
                        "name": "step",
                        "strategy": "random_no_repeat",
                        "files": names,
                        "volume_range": [0.8, 0.9],
                        "pitch_range": [0.95, 1.05],
                        "cooldown_ms": 120,
                        "max_voices": 4,
                    }
                ),
                encoding="utf-8",
            )

            audio = MockDivyrAudioManager()
            bridge = SonatyrAudioBridge(root, audio, cli_bin=None)
            first = bridge.play_sfx("step", volume=1.0, pan=0.2)
            blocked = bridge.play_sfx("step")
            self.assertIsNotNone(first)
            self.assertIsNone(blocked)

            time.sleep(0.14)
            second = bridge.play_sfx("step", volume=1.0)
            self.assertIsNotNone(second)
            self.assertNotEqual(first, second)
            for _path, vol, _pan, pitch in audio.sound_calls:
                self.assertGreaterEqual(vol, 0.8)
                self.assertLessEqual(vol, 0.9)
                self.assertGreaterEqual(pitch, 0.95)
                self.assertLessEqual(pitch, 1.05)

    @unittest.skipUnless(CLI_BIN.is_file(), "sonatyr-cli binary must be built first")
    def test_direct_cli_render_with_cache_miss_then_hit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            subprocess.run(
                [str(CLI_BIN), "init", str(root), "--name", "BridgeGame"],
                check=True,
                capture_output=True,
                text=True,
            )
            subprocess.run(
                [str(CLI_BIN), "create-sfx", str(root), "jump", "--name", "Jump"],
                check=True,
                capture_output=True,
                text=True,
            )

            project = SonatyrProject(root)
            self.assertEqual(project.list_songs(), ["main_theme"])
            self.assertEqual(project.list_sfx(), ["jump"])

            audio = MockDivyrAudioManager()
            bridge = SonatyrAudioBridge(root, audio, cli_bin=CLI_BIN)

            # First call renders directly into .sonatyr/.cache/divyr/ (cache miss)
            bridge.play_song("main_theme", prefer_direct=True)
            self.assertFalse(bridge.last_render_was_cache_hit)
            # Second call reuses hash cache (cache hit)
            bridge.play_song("main_theme", prefer_direct=True)
            self.assertTrue(bridge.last_render_was_cache_hit)

            # Direct SFX soundbank render (miss -> hit)
            first_sfx = bridge.play_sfx("jump", prefer_direct=True)
            self.assertIsNotNone(first_sfx)
            self.assertFalse(bridge.last_render_was_cache_hit)
            time.sleep(0.05)
            second_sfx = bridge.play_sfx("jump", prefer_direct=True)
            self.assertIsNotNone(second_sfx)
            self.assertTrue(bridge.last_render_was_cache_hit)


if __name__ == "__main__":
    unittest.main()
