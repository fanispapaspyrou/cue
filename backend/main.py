"""Vercel entrypoint (vercel.json: the backend service). Locally, use `cue serve`."""

import sys
from pathlib import Path

# The src layout is importable once the project is installed; if a build installs only the
# dependencies, find the package next to this file.
sys.path.insert(0, str(Path(__file__).parent / "src"))

from cue.serve import vercel_app

app = vercel_app()
