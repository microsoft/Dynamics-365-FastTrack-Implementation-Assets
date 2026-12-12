from __future__ import annotations

import os
import runpy
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "src" / "lib" / "dataverse" / "print-token.py"
SCRATCH = ROOT / "tests" / ".dataverse-token-scratch"


def touch(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.touch()


def main() -> int:
    ns = runpy.run_path(str(PUBLIC))
    fixture_path = ns["fixture_path"]

    original_env = os.environ.get("FSM_FIXTURE_CONFIG")
    if SCRATCH.exists():
        shutil.rmtree(SCRATCH)
    SCRATCH.mkdir(parents=True)

    explicit = SCRATCH / "explicit.json"
    local = SCRATCH / "fixture.local.json"
    sample = SCRATCH / "storyboard-fixture.json"
    touch(explicit)
    touch(local)
    touch(sample)

    try:
        fixture_path.__globals__["_LOCAL_FIXTURE"] = local
        fixture_path.__globals__["_SAMPLE_FIXTURE"] = sample

        os.environ["FSM_FIXTURE_CONFIG"] = str(explicit)
        assert fixture_path() == explicit

        del os.environ["FSM_FIXTURE_CONFIG"]
        assert fixture_path() == local

        local.unlink()
        assert fixture_path() == sample
    finally:
        if original_env is not None:
            os.environ["FSM_FIXTURE_CONFIG"] = original_env
        else:
            os.environ.pop("FSM_FIXTURE_CONFIG", None)
        if SCRATCH.exists():
            shutil.rmtree(SCRATCH)

    print("dataverse print-token unit checks passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
