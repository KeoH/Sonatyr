"""Drop-in Python bridge allowing Divyr games to consume `.sonatyr/` projects directly.

Requires Python 3.12+ standard library only. Pre-exported `manifest.json` / `.soundbank.json`
assets are preferred for zero-overhead releases; when missing (or when `prefer_direct=True`),
this bridge hashes the `.sonatyr/` JSON source files, invokes `sonatyr-cli` on cache misses,
and caches rendered stems/SFX inside `.sonatyr/.cache/divyr/`.
"""

from __future__ import annotations

import hashlib
import json
import random
import shutil
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


SONATYR_DIR = ".sonatyr"
CACHE_SUBDIR = Path(SONATYR_DIR) / ".cache" / "divyr"


def _sha256_files(paths: list[Path]) -> str:
    h = hashlib.sha256()
    for p in sorted(paths, key=lambda x: x.as_posix()):
        h.update(p.name.encode("utf-8"))
        h.update(b"\0")
        if p.is_file():
            h.update(p.read_bytes())
        h.update(b"\0")
    return h.hexdigest()[:16]


def _default_cli_bin() -> str | None:
    found = shutil.which("sonatyr-cli")
    if found:
        return found
    repo_root = Path(__file__).resolve().parents[2]
    for candidate in (
        repo_root / "target" / "release" / "sonatyr-cli",
        repo_root / "target" / "debug" / "sonatyr-cli",
    ):
        if candidate.is_file():
            return str(candidate)
    return None


class SonatyrProject:
    """Read-only inspector over a game's hidden `.sonatyr/` directory."""

    def __init__(self, game_root: str | Path) -> None:
        self.game_root = Path(game_root).resolve()
        self.sonatyr_dir = self.game_root / SONATYR_DIR
        self.project_file = self.sonatyr_dir / "project.json"

    def load_config(self) -> dict[str, Any]:
        if not self.project_file.is_file():
            raise FileNotFoundError(f"No .sonatyr/project.json found in {self.game_root}")
        return json.loads(self.project_file.read_text(encoding="utf-8"))

    def export_dir(self) -> Path:
        cfg = self.load_config()
        raw = str(cfg.get("export_dir", "assets/audio"))
        p = Path(raw)
        return p if p.is_absolute() else (self.game_root / p)

    def list_songs(self) -> list[str]:
        songs_dir = self.sonatyr_dir / "songs"
        if not songs_dir.is_dir():
            return []
        return sorted(
            d.name for d in songs_dir.iterdir() if d.is_dir() and (d / "song.json").is_file()
        )

    def load_song(self, slug: str) -> dict[str, Any]:
        song_path = self.sonatyr_dir / "songs" / slug / "song.json"
        if not song_path.is_file():
            raise FileNotFoundError(f"Song '{slug}' not found at {song_path}")
        return json.loads(song_path.read_text(encoding="utf-8"))

    def list_sfx(self) -> list[str]:
        sfx_dir = self.sonatyr_dir / "sfx"
        if not sfx_dir.is_dir():
            return []
        return sorted(
            p.name.removesuffix(".sfx.json")
            for p in sfx_dir.iterdir()
            if p.is_file() and p.name.endswith(".sfx.json")
        )

    def load_sfx(self, slug: str) -> dict[str, Any]:
        sfx_path = self.sonatyr_dir / "sfx" / f"{slug}.sfx.json"
        if not sfx_path.is_file():
            raise FileNotFoundError(f"SFX '{slug}' not found at {sfx_path}")
        return json.loads(sfx_path.read_text(encoding="utf-8"))

    def song_content_hash(self, slug: str) -> str:
        song_dir = self.sonatyr_dir / "songs" / slug
        files: list[Path] = [song_dir / "song.json"]
        pat_dir = song_dir / "patterns"
        if pat_dir.is_dir():
            files.extend(sorted(p for p in pat_dir.iterdir() if p.suffix == ".json"))
        return _sha256_files(files)

    def sfx_content_hash(self, slug: str) -> str:
        return _sha256_files([self.sonatyr_dir / "sfx" / f"{slug}.sfx.json"])


@dataclass
class _SoundbankRuntime:
    last_index: int = -1
    last_played_at: float = 0.0
    history: list[int] = field(default_factory=list)


class SonatyrAudioBridge:
    """Connects a `.sonatyr/` project to Divyr's `AudioManager`."""

    def __init__(
        self,
        game_root: str | Path,
        audio_manager: Any,
        *,
        cli_bin: str | Path | None = None,
        soundfont_path: str | Path | None = None,
        format: str = "wav",
    ) -> None:
        self.project = SonatyrProject(game_root)
        self.audio = audio_manager
        self.cli_bin = str(cli_bin) if cli_bin is not None else _default_cli_bin()
        self.soundfont_path = str(soundfont_path) if soundfont_path is not None else None
        self.format = format
        self._active_manifest: dict[str, Any] | None = None
        self._sfx_state: dict[str, _SoundbankRuntime] = {}
        self.last_render_was_cache_hit: bool | None = None

    def _run_cli(self, args: list[str]) -> dict[str, Any]:
        if not self.cli_bin:
            raise RuntimeError("sonatyr-cli binary not found; pass cli_bin=... or add it to PATH")
        proc = subprocess.run(
            [self.cli_bin, *args],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"sonatyr-cli failed ({proc.returncode}): {proc.stderr.strip()}")
        return json.loads(proc.stdout)

    def _pre_exported_song_manifest(self, slug: str) -> Path | None:
        song = self.project.load_song(slug)
        subpath = str(song.get("export_subpath") or f"music/{slug}")
        candidate = self.project.export_dir() / subpath / "manifest.json"
        if not candidate.is_file():
            return None
        try:
            manifest = json.loads(candidate.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return None
        stems = manifest.get("stems") or {}
        if not stems:
            return None
        for rel in stems.values():
            if not (candidate.parent / rel).is_file():
                return None
        return candidate

    def _ensure_direct_song_manifest(self, slug: str) -> Path:
        digest = self.project.song_content_hash(slug)
        rel_out = CACHE_SUBDIR / "songs" / slug / digest
        manifest_path = self.project.game_root / rel_out / "manifest.json"
        if manifest_path.is_file():
            self.last_render_was_cache_hit = True
            return manifest_path

        self.last_render_was_cache_hit = False
        cmd = [
            "render-song",
            str(self.project.game_root),
            slug,
            "--mode",
            "adaptive_stems",
            "--format",
            self.format,
            "--out-dir",
            rel_out.as_posix(),
        ]
        if self.soundfont_path:
            cmd.extend(["--soundfont", self.soundfont_path])
        self._run_cli(cmd)
        if not manifest_path.is_file():
            raise RuntimeError(f"Expected manifest was not generated at {manifest_path}")
        return manifest_path

    def play_song(
        self,
        slug: str,
        scene: str | None = None,
        *,
        prefer_direct: bool = False,
        loops: int = -1,
    ) -> dict[str, Any]:
        manifest_path: Path | None = None
        if not prefer_direct:
            manifest_path = self._pre_exported_song_manifest(slug)
            if manifest_path is not None:
                self.last_render_was_cache_hit = True
        if manifest_path is None:
            manifest_path = self._ensure_direct_song_manifest(slug)

        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        base_dir = manifest_path.parent
        stem_paths = {name: base_dir / rel for name, rel in manifest.get("stems", {}).items()}
        scenes = manifest.get("scenes", {})

        volumes: dict[str, float] = {name: 1.0 for name in stem_paths}
        selected_scene = scene
        if selected_scene is None and scenes:
            selected_scene = next(iter(scenes.keys()))
        if selected_scene and selected_scene in scenes:
            for name, vol in scenes[selected_scene].items():
                if name in volumes:
                    volumes[name] = max(0.0, min(1.0, float(vol)))

        self.audio.play_music_stems(stem_paths, volumes=volumes, loops=loops)
        self._active_manifest = manifest
        return manifest

    def set_scene(self, scene_name: str, *, fade_seconds: float = 0.6) -> bool:
        if not self._active_manifest:
            return False
        scenes = self._active_manifest.get("scenes", {})
        if scene_name not in scenes:
            return False
        mix = {
            name: max(0.0, min(1.0, float(vol)))
            for name, vol in scenes[scene_name].items()
        }
        self.audio.set_music_mix(mix, fade_seconds=fade_seconds)
        return True

    def _pre_exported_soundbank(self, slug: str) -> Path | None:
        doc = self.project.load_sfx(slug)
        subpath = str(doc.get("export_subpath") or f"sfx/{slug}")
        candidate = self.project.export_dir() / subpath / f"{slug}.soundbank.json"
        if not candidate.is_file():
            return None
        try:
            sb = json.loads(candidate.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return None
        files = sb.get("files") or []
        if not files or not all((candidate.parent / f).is_file() for f in files):
            return None
        return candidate

    def _ensure_direct_soundbank(self, slug: str) -> Path:
        digest = self.project.sfx_content_hash(slug)
        rel_out = CACHE_SUBDIR / "sfx" / slug / digest
        sb_path = self.project.game_root / rel_out / f"{slug}.soundbank.json"
        if sb_path.is_file():
            self.last_render_was_cache_hit = True
            return sb_path

        self.last_render_was_cache_hit = False
        cmd = [
            "render-sfx",
            str(self.project.game_root),
            slug,
            "--batch",
            "--format",
            self.format,
            "--out-dir",
            rel_out.as_posix(),
        ]
        self._run_cli(cmd)
        if not sb_path.is_file():
            raise RuntimeError(f"Expected soundbank was not generated at {sb_path}")
        return sb_path

    def play_sfx(
        self,
        slug: str,
        *,
        prefer_direct: bool = False,
        volume: float = 1.0,
        pan: float = 0.0,
        **kwargs: Any,
    ) -> Any:
        sb_path: Path | None = None
        if not prefer_direct:
            sb_path = self._pre_exported_soundbank(slug)
            if sb_path is not None:
                self.last_render_was_cache_hit = True
        if sb_path is None:
            sb_path = self._ensure_direct_soundbank(slug)

        sb = json.loads(sb_path.read_text(encoding="utf-8"))
        files: list[str] = list(sb.get("files") or [])
        if not files:
            return None

        state = self._sfx_state.setdefault(slug, _SoundbankRuntime())
        cooldown_s = max(0.0, float(sb.get("cooldown_ms", 0)) / 1000.0)
        now = time.monotonic()
        if cooldown_s > 0.0 and state.last_played_at > 0.0 and (now - state.last_played_at) < cooldown_s:
            return None

        if len(files) == 1:
            idx = 0
        elif sb.get("strategy") == "random_no_repeat":
            choices = [i for i in range(len(files)) if i != state.last_index]
            idx = random.choice(choices)
        else:
            idx = random.randrange(len(files))

        state.last_index = idx
        state.last_played_at = now
        state.history.append(idx)

        vol_range = sb.get("volume_range", [1.0, 1.0])
        pitch_range = sb.get("pitch_range", [1.0, 1.0])
        eff_vol = max(0.0, min(1.0, float(volume) * random.uniform(float(vol_range[0]), float(vol_range[1]))))
        eff_pitch = max(0.1, min(4.0, random.uniform(float(pitch_range[0]), float(pitch_range[1]))))
        chosen_path = sb_path.parent / files[idx]
        return self.audio.play_sound(chosen_path, volume=eff_vol, pan=pan, pitch=eff_pitch, **kwargs)
