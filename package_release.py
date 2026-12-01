"""
Script de packaging & release pour le Kit fischertechnik 30 402 (SCADA / FT-View / Scratch).

Actions :
  1. Régénère le pack Scratch industriel (scratch_library/sprites/*.sprite3, svg/, kit_industriel_30402.sb3)
  2. Reconstruit les studios autonomes HTML (CODESYS, FBD) si Node.js est présent
  3. Empaquette 2 archives prêtes à partager dans dist/ :
     - dist/ft30402-scratch-library.zip : extension TurboWarp + 16 sprites .sprite3 + 54 SVG + .sb3
     - dist/ft30402-kit-complet.zip     : kit complet propre (SCADA, FT-View, Studios, Python, MCP, Scratch, Docs)

Usage :
  python package_release.py
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"

EXCLUDE_DIRS = {
    ".git",
    "__pycache__",
    ".venv",
    "venv",
    "dist",
    "build",
    "Photos-1-001",
    ".vscode",
    ".idea",
}

EXCLUDE_SUFFIXES = {".pyc", ".pyo", ".db", ".db-wal", ".db-shm"}
EXCLUDE_NAMES = {"Thumbs.db", ".DS_Store"}


def should_include(rel_path: Path) -> bool:
    for part in rel_path.parts:
        if part in EXCLUDE_DIRS or part.endswith(".egg-info"):
            return False
    if rel_path.name in EXCLUDE_NAMES or rel_path.suffix in EXCLUDE_SUFFIXES:
        return False
    return True


def rebuild_generated_assets() -> None:
    print("🔄 1/3 — Régénération de scratch_library/...")
    subprocess.run(
        [sys.executable, str(ROOT / "scratch_library" / "build_scratch_library.py")],
        cwd=str(ROOT),
        check=True,
    )

    node = shutil.which("node")
    if node:
        for script in (
            ROOT / "codesys_studio" / "build_singlefile.mjs",
            ROOT / "fbd_studio" / "build_singlefile.mjs",
        ):
            if script.exists():
                print(f"🔄 Reconstruction studio autonome : {script.relative_to(ROOT)}...")
                subprocess.run([node, str(script)], cwd=str(ROOT), check=True)


def build_scratch_zip() -> Path:
    out_zip = DIST / "ft30402-scratch-library.zip"
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(ROOT / "ft30402_turbowarp.js", "ft30402_turbowarp.js")
        tdb = ROOT / "exemples" / "tableau_de_bord_30402.sb3"
        if tdb.exists():
            zf.write(tdb, "tableau_de_bord_30402.sb3")
        lib_dir = ROOT / "scratch_library"
        for p in sorted(lib_dir.rglob("*")):
            if p.is_file() and should_include(p.relative_to(ROOT)):
                zf.write(p, str(p.relative_to(ROOT)).replace("\\", "/"))
    return out_zip


def build_full_kit_zip() -> Path:
    out_zip = DIST / "ft30402-kit-complet.zip"
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(ROOT.rglob("*")):
            if not p.is_file():
                continue
            rel = p.relative_to(ROOT)
            if not should_include(rel):
                continue
            zf.write(p, f"ft30402-kit/{str(rel).replace(chr(92), '/')}")
    return out_zip


def main() -> None:
    DIST.mkdir(parents=True, exist_ok=True)
    rebuild_generated_assets()

    print("📦 2/3 — Création de dist/ft30402-scratch-library.zip...")
    z1 = build_scratch_zip()

    print("📦 3/3 — Création de dist/ft30402-kit-complet.zip...")
    z2 = build_full_kit_zip()

    for z in (z1, z2):
        with zipfile.ZipFile(z, "r") as zf:
            assert zf.testzip() is None, f"Archive corrompue : {z}"
            count = len(zf.namelist())
        size_kb = z.stat().st_size / 1024
        print(f"✅ {z.relative_to(ROOT)} — {count} fichiers ({size_kb:.1f} Ko)")


if __name__ == "__main__":
    main()
