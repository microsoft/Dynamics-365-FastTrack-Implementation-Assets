"""Acquire a Dataverse access token using MSAL Public Client cache.

First run opens a browser for interactive sign-in. Later runs use the cache at:

  logs/.token_cache-<cache-name>.bin

This is the testkit's self-contained auth path and avoids Azure CLI when
Conditional Access blocks the Azure CLI app.
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

try:
    import msal
except ImportError as exc:
    raise SystemExit("Missing dependency: msal. Install with `pip install msal`.") from exc


PUBLIC_CLIENT_ID = "51f81489-12ee-4a9e-aaae-a2591f45987d"
REPO_ROOT = Path(__file__).resolve().parents[2]
CACHE_DIR = REPO_ROOT / "logs"


def safe_cache_name(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]+", "-", value).strip("-") or "dataverse"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Get a Dataverse bearer token via MSAL.")
    parser.add_argument("--org-url", required=True, help="Dataverse org URL, e.g. https://org.crm.dynamics.com")
    parser.add_argument("--tenant-id", required=True, help="Tenant ID or verified tenant domain")
    parser.add_argument("--client-id", default=PUBLIC_CLIENT_ID, help="Public client ID")
    parser.add_argument("--cache-name", default=None, help="Cache suffix; defaults to org host")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    org_url = args.org_url.rstrip("/")
    cache_name = safe_cache_name(args.cache_name or org_url.replace("https://", "").replace("http://", ""))
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_file = CACHE_DIR / f".token_cache-{cache_name}.bin"

    cache = msal.SerializableTokenCache()
    if cache_file.exists():
        cache.deserialize(cache_file.read_text(encoding="utf-8"))

    app = msal.PublicClientApplication(
        args.client_id,
        authority=f"https://login.microsoftonline.com/{args.tenant_id}",
        token_cache=cache,
    )
    scopes = [f"{org_url}/.default"]

    result = None
    accounts = app.get_accounts()
    if accounts:
        result = app.acquire_token_silent(scopes, account=accounts[0])
        if result and "access_token" in result:
            print("Using cached MSAL token", file=sys.stderr)

    if not result or "access_token" not in result:
        print("Opening browser for interactive MSAL auth...", file=sys.stderr)
        result = app.acquire_token_interactive(scopes=scopes, prompt="select_account")

    if cache.has_state_changed:
        cache_file.write_text(cache.serialize(), encoding="utf-8")

    token = result.get("access_token") if result else None
    if not token:
        detail = result.get("error_description") if isinstance(result, dict) else str(result)
        raise SystemExit(detail or "MSAL returned no access token.")

    print(token)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
