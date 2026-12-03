"""Print a Dataverse bearer token for the testkit fixture org to stdout.

Uses the testkit's own MSAL helper/cache and never imports DemoEnvForge. Prints
ONLY the token (last line) so the caller can capture it. Any diagnostic prints
go to stderr.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[3]
_LOCAL_FIXTURE = _ROOT / "config" / "fixture.local.json"
_SAMPLE_FIXTURE = _ROOT / "src" / "demos" / "storyboard-fixture.json"
_TOKEN_SCRIPT = _ROOT / "src" / "tools" / "dataverse-token.py"


def fixture_path() -> Path:
    explicit = os.environ.get("FSM_FIXTURE_CONFIG")
    if explicit:
        return Path(explicit)
    if _LOCAL_FIXTURE.exists():
        return _LOCAL_FIXTURE
    return _SAMPLE_FIXTURE


def main() -> int:
    cfg = json.loads(fixture_path().read_text(encoding="utf-8"))
    org_url = cfg["org"]["url"]
    if not org_url.startswith("http"):
        org_url = "https://" + org_url
    tenant_id = cfg["org"]["tenantId"]
    cache_name = cfg["org"].get("cacheName") or org_url.replace("https://", "").replace("http://", "")
    proc = subprocess.run(
        [
            sys.executable,
            str(_TOKEN_SCRIPT),
            "--org-url",
            org_url,
            "--tenant-id",
            tenant_id,
            "--cache-name",
            cache_name,
        ],
        text=True,
        capture_output=True,
        check=False,
    )
    if proc.stderr:
        print(proc.stderr, file=sys.stderr, end="")
    if proc.returncode:
        print(proc.stdout, file=sys.stderr, end="")
        return proc.returncode
    token = (proc.stdout or "").strip().splitlines()[-1]
    print(token)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
