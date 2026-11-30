#!/usr/bin/env python3
"""Run the TeslaMate summary against a local stand-in for TeslaMateApi."""

import importlib.util
import json
import os
import subprocess
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "teslamate" / "monthly.py"


def check(condition, detail):
    if not condition:
        raise SystemExit(detail)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        self.server.hits.append((parsed.path, parsed.query, self.headers.get("Authorization")))
        if "command" in parsed.path or parsed.path.endswith("/wake_up"):
            self.send_error(500)
            return
        parts = [part for part in parsed.path.split("/") if part]
        if len(parts) != 5 or parts[:3] != ["api", "v1", "cars"] or parts[4] not in ("drives", "charges"):
            self.send_error(404)
            return
        kind = parts[4]
        qs = urllib.parse.parse_qs(parsed.query)
        page = int(qs.get("page", ["1"])[0])
        show = int(qs.get("show", ["100"])[0])
        if kind == "drives":
            if page == 1:
                items = [self.drive(i) for i in range(show)]
            elif page == 2:
                items = [self.drive(show)]
            else:
                items = []
            key = "drives"
        else:
            items = [self.charge()] if page == 1 else []
            key = "charges"
        body = {
            "data": {
                "car": {"car_id": int(parts[3]), "car_name": "Example Car"},
                "units": {"unit_of_length": "km", "unit_of_temperature": "C"},
                key: items,
            }
        }
        raw = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def drive(self, index):
        return {
            "drive_id": index + 1,
            "start_date": "2026-11-02T00:00:00Z",
            "start_address": "1 Example Road",
            "odometer_details": {"odometer_distance": 1},
            "energy_consumed_net": None if index == 0 else 0.5,
        }

    def charge(self):
        return {
            "charge_id": 1,
            "charge_energy_added": 5.5,
            "cost": 2.5,
            "address": "1 Example Road",
            "latitude": 48.1,
            "longitude": 11.5,
        }

    def log_message(self, fmt, *args):
        return


def load():
    spec = importlib.util.spec_from_file_location("monthly", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def run(args, env):
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        env=env,
        text=True,
        capture_output=True,
        check=False,
    )


def main():
    module = load()
    quiet = module.summarize(
        [
            {
                "odometer_details": {"odometer_distance": 10},
                "energy_consumed_net": 2,
                "start_address": "1 Example Road",
            }
        ],
        [{"charge_energy_added": 1, "cost": 0}],
        "km",
        "1",
        "2026-11",
    )
    check("distance  10.0 km" in quiet, quiet)
    check("efficiency  20.0 kWh/100 km" in quiet, quiet)
    check("cost  not set" in quiet, quiet)
    check("Example Road" not in quiet, quiet)

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    httpd.hits = []
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{httpd.server_address[1]}"
    try:
        env = os.environ.copy()
        for name in ("TESLAMATE_URL", "TESLAMATE_USER", "TESLAMATE_PASS", "TESLAMATE_TOKEN", "CAR_ID"):
            env.pop(name, None)
        missing = run(["--month", "2026-11"], env)
        check(missing.returncode != 0, "missing URL should fail")
        check("TESLAMATE_URL" in missing.stderr, missing.stderr)

        env["TESLAMATE_URL"] = base
        env["TESLAMATE_USER"] = "example"
        env["TESLAMATE_PASS"] = "example"
        basic = run(["--month", "2026-11"], env)
        check(basic.returncode == 0, basic.stderr or basic.stdout)
        output = basic.stdout
        check("distance  101.0 km" in output, output)
        check("drives  101" in output, output)
        check("energy used  50.0 kWh" in output, output)
        check("efficiency  49.5 kWh/100 km" in output, output)
        check("charge sessions  1" in output, output)
        check("kWh added  5.5" in output, output)
        check("cost  2.50" in output, output)
        check("Example Car" not in output and "Example Road" not in output, output)
        check("48.1" not in output, output)
        drive_pages = []
        for path, query, auth in httpd.hits:
            check(auth == "Basic ZXhhbXBsZTpleGFtcGxl", auth)
            check("/command" not in path and "wake_up" not in path, path)
            if path.endswith("/drives"):
                drive_pages.append(urllib.parse.parse_qs(query).get("page"))
                qs = urllib.parse.parse_qs(query)
                check(qs["startDate"] == ["2026-11-01T00:00:00Z"], qs)
                check(qs["endDate"] == ["2026-12-01T00:00:00Z"], qs)
        check(drive_pages == [["1"], ["2"]], drive_pages)

        httpd.hits.clear()
        env.pop("TESLAMATE_USER")
        env.pop("TESLAMATE_PASS")
        env["TESLAMATE_TOKEN"] = "example-token"
        token = run(["--month", "2026-11", "--car", "2"], env)
        check(token.returncode == 0, token.stderr or token.stdout)
        check("example-token" not in token.stdout, token.stdout)
        check(any(item[0] == "/api/v1/cars/2/drives" for item in httpd.hits), httpd.hits)
        check(all(item[2] == "Bearer example-token" for item in httpd.hits), httpd.hits)
    finally:
        httpd.shutdown()

    print("teslamate monthly ok")


if __name__ == "__main__":
    main()
