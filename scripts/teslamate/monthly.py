#!/usr/bin/env python3
"""Print one month of drives and charges from a self-hosted TeslaMateApi.

Reads GET /api/v1/cars/{id}/drives and GET /api/v1/cars/{id}/charges.
The base URL is TESLAMATE_URL, for example https://teslamate.example.com.
Optional Basic auth is TESLAMATE_USER and TESLAMATE_PASS. Optional bearer
auth is TESLAMATE_TOKEN. CAR_ID defaults to 1. Nothing is written back.

TeslaMateApi pages with page and show (this script asks for 100). Date
filters are startDate and endDate in UTC RFC3339. The month window is
start inclusive and the next month exclusive. The API keeps a drive when
start_date >= start and end_date <= end.

Distance comes from odometer_details.odometer_distance, in the unit
reported as units.unit_of_length (km or mi). Energy used is the sum of
energy_consumed_net (kWh). Charge energy is charge_energy_added. Cost is
printed only when the summed cost is not zero. Car name, addresses, and
coordinates are ignored.
"""

import argparse
import base64
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

PAGE = 100
# ponytail: 50 pages is 5,000 rows. A month is far smaller. Raise the cap
# if one car exceeds it.
PAGE_CAP = 50


def month_bounds(month):
    if len(month) != 7 or month[4] != "-":
        raise SystemExit("Month must be YYYY-MM.")
    year_s, month_s = month.split("-")
    if not year_s.isdigit() or not month_s.isdigit():
        raise SystemExit("Month must be YYYY-MM.")
    year = int(year_s)
    mon = int(month_s)
    if mon < 1 or mon > 12:
        raise SystemExit("Month must be YYYY-MM.")
    if mon == 12:
        end = datetime(year + 1, 1, 1, tzinfo=timezone.utc)
    else:
        end = datetime(year, mon + 1, 1, tzinfo=timezone.utc)
    start = datetime(year, mon, 1, tzinfo=timezone.utc)
    return start.strftime("%Y-%m-%dT%H:%M:%SZ"), end.strftime("%Y-%m-%dT%H:%M:%SZ")


def base_url():
    raw = os.environ.get("TESLAMATE_URL", "").strip()
    if not raw:
        raise SystemExit("Set TESLAMATE_URL, for example https://teslamate.example.com")
    parts = urllib.parse.urlsplit(raw)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise SystemExit("TESLAMATE_URL must be an http or https URL.")
    if parts.username or parts.password:
        raise SystemExit("Put the login in TESLAMATE_USER and TESLAMATE_PASS, not in the URL.")
    path = parts.path.rstrip("/")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, "", ""))


def car_id(value):
    if not value.isdigit() or int(value) < 1:
        raise SystemExit("Car id must be a positive integer.")
    return str(int(value))


def auth_headers():
    headers = {"Accept": "application/json", "User-Agent": "teslamate-monthly"}
    token = os.environ.get("TESLAMATE_TOKEN", "").strip()
    user = os.environ.get("TESLAMATE_USER", "")
    password = os.environ.get("TESLAMATE_PASS", "")
    if token:
        headers["Authorization"] = "Bearer " + token
        return headers
    if user or password:
        if user == "" or password == "":
            raise SystemExit("Set both TESLAMATE_USER and TESLAMATE_PASS, or neither.")
        pair = base64.b64encode(f"{user}:{password}".encode()).decode("ascii")
        headers["Authorization"] = "Basic " + pair
    return headers


def fetch_all(root, car, kind, start, end, headers):
    rows = []
    unit = ""
    page = 1
    while page <= PAGE_CAP:
        query = urllib.parse.urlencode(
            {"startDate": start, "endDate": end, "page": page, "show": PAGE}
        )
        url = f"{root}/api/v1/cars/{car}/{kind}?{query}"
        request = urllib.request.Request(url, headers=headers, method="GET")
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            detail = err.read().decode("utf-8", "replace")[:200]
            raise SystemExit(f"TeslaMate API returned {err.code} for {kind}: {detail}") from None
        except urllib.error.URLError as err:
            raise SystemExit(f"Could not reach TeslaMate API for {kind}: {err.reason}") from None
        except json.JSONDecodeError:
            raise SystemExit(f"TeslaMate API returned non-JSON for {kind}.") from None
        data = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(data, dict) or not isinstance(data.get(kind), list):
            raise SystemExit(f"Unexpected {kind} response. Expected data.{kind}.")
        rows.extend(data[kind])
        units = data.get("units") if isinstance(data.get("units"), dict) else {}
        if not unit and isinstance(units.get("unit_of_length"), str):
            unit = units["unit_of_length"]
        if len(data[kind]) < PAGE:
            return rows, unit
        page += 1
    raise SystemExit(f"{kind}: stopped after {PAGE_CAP} pages.")


def _number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _distance(drive):
    details = drive.get("odometer_details")
    if not isinstance(details, dict):
        return None
    return _number(details.get("odometer_distance"))


def summarize(drives, charges, unit, car, month):
    distances = [value for value in (_distance(drive) for drive in drives) if value is not None]
    energies = [value for value in (_number(drive.get("energy_consumed_net")) for drive in drives) if value is not None]
    added = [_number(charge.get("charge_energy_added")) for charge in charges]
    added = [value for value in added if value is not None]
    costs = [_number(charge.get("cost")) for charge in charges]
    costs = [value for value in costs if value is not None]
    unit_label = unit if unit in ("km", "mi") else (unit or "units")

    lines = [f"month  {month}", f"car  {car}"]
    if distances:
        lines.append(f"distance  {sum(distances):.1f} {unit_label}")
    else:
        lines.append("distance  unknown")
    lines.append(f"drives  {len(drives)}")
    if energies:
        lines.append(f"energy used  {sum(energies):.1f} kWh")
        if distances and sum(distances) > 0:
            per = sum(energies) / sum(distances) * 100
            lines.append(f"efficiency  {per:.1f} kWh/100 {unit_label}")
    else:
        lines.append("energy used  unknown")
    lines.append(f"charge sessions  {len(charges)}")
    if added:
        lines.append(f"kWh added  {sum(added):.1f}")
    else:
        lines.append("kWh added  unknown")
    if costs and sum(costs) != 0:
        lines.append(f"cost  {sum(costs):.2f}")
    else:
        lines.append("cost  not set")
    return "\n".join(lines) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description="Print a month of TeslaMate drives and charges.")
    parser.add_argument("--month", default="", help="YYYY-MM in UTC. Defaults to the current UTC month.")
    parser.add_argument("--car", default="", help="Car id. Defaults to CAR_ID or 1.")
    args = parser.parse_args(argv)
    month = args.month or datetime.now(timezone.utc).strftime("%Y-%m")
    start, end = month_bounds(month)
    car = car_id(args.car or os.environ.get("CAR_ID", "") or "1")
    root = base_url()
    headers = auth_headers()
    drives, unit = fetch_all(root, car, "drives", start, end, headers)
    charges, charge_unit = fetch_all(root, car, "charges", start, end, headers)
    sys.stdout.write(summarize(drives, charges, unit or charge_unit, car, month))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
