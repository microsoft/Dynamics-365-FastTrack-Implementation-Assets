"""Seed a small pool of extra bookings for the FSM upsync-UX test.

The upsync-onsave experiment (tests/upsync-onsave.spec.mjs) needs a multi-row
home list so it can measure "open the NEXT booking" after a save. This fixture
adds N benign Scheduled bookings assigned to the same resource as the configured
fixture booking for a given day.

Design notes:
  - Idempotent: bookings are upserted by name (M1-UPSYNC-<date>-NN); re-running
    reports skips, never duplicates.
  - No new foundation records: pricelist / work-order type / service account /
    incident type are cloned from the hero booking's work order, so every
    reference is guaranteed valid in this env.
  - Uses the testkit's own MSAL auth helper/cache so it never touches the
    machine-global PAC profile (which a concurrent session may have retargeted)
    and never depends on DemoEnvForge being present.

Usage (from field-service-mobile-playwright-testkit):
  python src/fixtures/seed-upsync-bookings.py --count 4
  python src/fixtures/seed-upsync-bookings.py --count 4 --date 2026-07-24
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[2]
_LOCAL_FIXTURE = _ROOT / "config" / "fixture.local.json"
_TOKEN_SCRIPT = _ROOT / "src" / "tools" / "dataverse-token.py"


# Slots (UTC) that don't collide with the hero booking (11:00Z).
_SLOTS = ["07:00", "08:00", "13:00", "14:00", "15:00", "16:00"]

_WO_SYS_SCHEDULED = 690970000  # msdyn_systemstatus = Scheduled


def _default_fixture() -> Path:
    explicit = os.environ.get("FSM_FIXTURE_CONFIG")
    if explicit:
        return Path(explicit)
    return _LOCAL_FIXTURE


def _configured_guid(value: str, field: str) -> str:
    try:
        parsed = uuid.UUID(str(value))
    except ValueError as error:
        raise ValueError(f"Set {field} to a real GUID in the local fixture configuration.") from error
    if parsed.int == 0:
        raise ValueError(f"Set {field} to a real GUID in the local fixture configuration.")
    return str(parsed)


def _api(cfg: dict) -> str:
    org_url = cfg["org"]["url"]
    if not org_url.startswith("http"):
        org_url = "https://" + org_url
    return org_url.rstrip("/") + "/api/data/v9.2"


def _token(cfg: dict) -> str:
    org_url = cfg["org"]["url"]
    if not org_url.startswith("http"):
        org_url = "https://" + org_url
    cache_name = cfg["org"].get("cacheName") or org_url.replace("https://", "").replace("http://", "")
    proc = subprocess.run(
        [
            sys.executable,
            str(_TOKEN_SCRIPT),
            "--org-url",
            org_url,
            "--tenant-id",
            cfg["org"]["tenantId"],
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
        raise RuntimeError(f"Token helper failed with exit code {proc.returncode}")
    token = (proc.stdout or "").strip().splitlines()[-1]
    if not token:
        raise RuntimeError("Token helper returned no token")
    return token


def _req(method: str, url: str, tok: str, body: dict | None = None) -> dict | None:
    headers = {
        "Authorization": f"Bearer {tok}",
        "OData-Version": "4.0",
        "OData-MaxVersion": "4.0",
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Prefer": "return=representation",
    }
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            raw = resp.read().decode()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        print(f"  HTTP {e.code}: {e.read().decode()[:300]}", file=sys.stderr)
        raise


def _get(api: str, entity_set: str, tok: str, **params) -> list[dict]:
    url = f"{api}/{entity_set}?" + urllib.parse.urlencode(params)
    return (_req("GET", url, tok) or {}).get("value", [])


def _esc(v: str) -> str:
    return v.replace("'", "''")


def _hero_foundation(api: str, tok: str, hero_booking_id: str) -> dict[str, str]:
    """Return the odata.bind bindings cloned from the hero booking's WO."""
    bk = _req(
        "GET",
        f"{api}/bookableresourcebookings({hero_booking_id})?$select=_msdyn_workorder_value",
        tok,
    )
    wo_id = bk["_msdyn_workorder_value"]
    wo = _req(
        "GET",
        f"{api}/msdyn_workorders({wo_id})?$select="
        "_msdyn_pricelist_value,_msdyn_workordertype_value,"
        "_msdyn_serviceaccount_value,_msdyn_primaryincidenttype_value",
        tok,
    )
    return {
        "msdyn_pricelist@odata.bind": f"/pricelevels({wo['_msdyn_pricelist_value']})",
        "msdyn_workordertype@odata.bind": f"/msdyn_workordertypes({wo['_msdyn_workordertype_value']})",
        "msdyn_serviceaccount@odata.bind": f"/accounts({wo['_msdyn_serviceaccount_value']})",
        "msdyn_primaryincidenttype@odata.bind": f"/msdyn_incidenttypes({wo['_msdyn_primaryincidenttype_value']})",
    }


def _upsert(api: str, entity_set: str, id_field: str, name_filter: str,
            payload: dict, tok: str, label: str) -> tuple[str, bool]:
    """Return (id, created?). Skips create when a record already matches."""
    existing = _get(api, entity_set, tok, **{"$select": id_field, "$filter": name_filter, "$top": "1"})
    if existing:
        print(f"  skip  {label}")
        return existing[0][id_field], False
    rec = _req("POST", f"{api}/{entity_set}", tok, payload)
    print(f"  create {label}")
    return rec[id_field], True


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--count", type=int, default=4)
    ap.add_argument("--date", default=dt.date.today().isoformat(),
                    help="YYYY-MM-DD (default: today, host clock)")
    ap.add_argument("--fixture", default=str(_default_fixture()),
                    help="Path to fixture config JSON; defaults to FSM_FIXTURE_CONFIG or config/fixture.local.json")
    ap.add_argument("--resource-id", default=None,
                    help="Bookable resource ID; defaults to fixture.resource.id")
    ap.add_argument("--hero-booking-id", default=None,
                    help="Booking ID used to clone valid work-order foundation fields; defaults to fixture.target.id")
    args = ap.parse_args()

    if args.count > len(_SLOTS):
        print(f"  max {len(_SLOTS)} bookings (slot pool); clamping.", file=sys.stderr)
        args.count = len(_SLOTS)

    fixture_path = Path(args.fixture)
    cfg = json.loads(fixture_path.read_text(encoding="utf-8"))
    resource_id = _configured_guid(args.resource_id or cfg.get("resource", {}).get("id"), "resource.id")
    hero_booking_id = _configured_guid(args.hero_booking_id or cfg.get("target", {}).get("id"), "target.id")
    scheduled_status = _configured_guid(cfg.get("statuses", {}).get("Scheduled"), "statuses.Scheduled")
    org_host = cfg.get("org", {}).get("url", "")
    if not org_host or "<" in org_host or org_host.lower().startswith(("contoso.", "example.")):
        raise ValueError("Set org.url to your environment hostname in the local fixture configuration.")
    tok = _token(cfg)
    api = _api(cfg)

    day = dt.date.fromisoformat(args.date)
    day_tag = day.strftime("%Y%m%d")
    foundation = _hero_foundation(api, tok, hero_booking_id)

    # Pick a service account name for the booking label (reuse hero's account).
    acc = _get(api, "accounts", tok, **{"$select": "name", "$top": "1",
               "$filter": "name ne null"})
    acc_name = acc[0]["name"] if acc else "Demo Account"

    created = skipped = 0
    booking_names: list[str] = []
    for i in range(1, args.count + 1):
        hh, mm = _SLOTS[i - 1].split(":")
        start = dt.datetime(day.year, day.month, day.day, int(hh), int(mm),
                            tzinfo=dt.timezone.utc)
        end = start + dt.timedelta(minutes=60)
        wo_name = f"M1-UPSYNC-{day_tag}-{i:02d}"
        bk_name = f"{wo_name} - {acc_name}"

        wo_payload = {
            "msdyn_name": wo_name,
            "msdyn_taxable": False,
            "msdyn_systemstatus": _WO_SYS_SCHEDULED,
            "msdyn_timefrompromised": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "msdyn_timetopromised": end.strftime("%Y-%m-%dT%H:%M:%SZ"),
            **foundation,
        }
        wo_id, wo_new = _upsert(
            api, "msdyn_workorders", "msdyn_workorderid",
            f"msdyn_name eq '{_esc(wo_name)}'", wo_payload, tok, f"WO {wo_name}")

        bk_payload = {
            "name": bk_name,
            "starttime": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "endtime": end.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "duration": 60,
            "Resource@odata.bind": f"/bookableresources({resource_id})",
            "BookingStatus@odata.bind": f"/bookingstatuses({scheduled_status})",
            "msdyn_workorder@odata.bind": f"/msdyn_workorders({wo_id})",
        }
        _bk_id, bk_new = _upsert(
            api, "bookableresourcebookings", "bookableresourcebookingid",
            f"name eq '{_esc(bk_name)}'", bk_payload, tok, f"BK {bk_name[:60]}")
        booking_names.append(bk_name)
        created += int(bk_new)
        skipped += int(not bk_new)

    print(f"\nDone: {created} created, {skipped} skipped (idempotent).")
    resource_name = cfg.get("resource", {}).get("name") or resource_id
    print("Bookings for resource", resource_name, "on", args.date + ":")
    for n in booking_names:
        print("  -", n)
    print("\nRe-sync FSM (pull-to-refresh or a forced sync deep link) to see them.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
