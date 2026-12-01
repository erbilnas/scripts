#!/usr/bin/env python3
"""Run the YouTube Music scripts against in-memory stand-ins. No network."""

import contextlib
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / "scripts" / "youtube-music"
SECRET = "SUPER_SECRET_COOKIE_VALUE"
TOKEN = "SUPER_SECRET_REFRESH_TOKEN"
PL = "PLxxxxxxxxxxxxxxxxxxxxxx"


def check(condition, detail):
    if not condition:
        raise SystemExit(detail)


def quiet_main(module, argv, **kwargs):
    stdout = io.StringIO()
    stderr = io.StringIO()
    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
        code = module.main(argv, **kwargs)
    combined = stdout.getvalue() + stderr.getvalue()
    check(SECRET not in combined and TOKEN not in combined, combined)
    return code, stdout.getvalue()


def load(name):
    path = FOLDER / f"{name}.py"
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class YTMusicServerError(Exception):
    pass


class YTMusicUserError(Exception):
    pass


class FakeClient:
    def __init__(self, tracks, suggestions=None, failures=None, track_count=None, explode=None):
        self.tracks = tracks
        self.suggestions = suggestions or []
        self.failures = failures or {}
        self.track_count = track_count
        self.explode = explode
        self.calls = []
        self.likes = []

    def get_playlist(self, playlist_id, limit=None, related=False, suggestions_limit=0):
        self.calls.append((playlist_id, limit, related, suggestions_limit))
        if self.explode:
            raise self.explode
        payload = {"title": "Example", "tracks": self.tracks, "suggestions": self.suggestions}
        if self.track_count is not None:
            payload["trackCount"] = self.track_count
        return payload

    def rate_song(self, video_id, rating="LIKE"):
        plan = self.failures.get(video_id)
        if isinstance(plan, list) and plan:
            exc = plan.pop(0)
            if exc is not None:
                raise exc
        self.likes.append((video_id, rating))
        return {"status": "ok"}


def song(video_id, title, status="INDIFFERENT", artists=None, album="Album", duration="2:58"):
    return {
        "videoId": video_id,
        "title": title,
        "artists": artists if artists is not None else [{"name": "Ada"}, {"name": "Bea"}],
        "album": {"name": album} if album is not None else None,
        "duration": duration,
        "duration_seconds": 178,
        "likeStatus": status,
    }


def test_ids(module):
    check(module.playlist_id(PL) == PL, module.playlist_id(PL))
    check(module.playlist_id("  VL" + PL + " ") == PL, "VL prefix")
    url = f"https://music.youtube.com/playlist?list={PL}&si=tracking"
    check(module.playlist_id(url) == PL, url)
    watch = f"https://www.youtube.com/watch?v=aaaaaaaaaaa&list={PL}"
    check(module.playlist_id(watch) == PL, watch)
    browse = f"https://music.youtube.com/browse/VL{PL}"
    check(module.playlist_id(browse) == PL, browse)
    check(module.playlist_id("LM") == "LM", "liked songs id")
    for bad in (
        "",
        "   ",
        f"http://music.youtube.com/playlist?list={PL}",
        f"https://evil.example/playlist?list={PL}",
        "not an id",
        "PL has spaces",
        f"https://music.youtube.com/playlist?list=",
    ):
        try:
            module.playlist_id(bad)
        except SystemExit:
            continue
        raise SystemExit(f"accepted bad playlist: {bad!r}")


def test_like(module):
    sleeps = []
    logs = []
    tracks = [
        song("aaaaaaaaaaa", "Already", "LIKE"),
        song("bbbbbbbbbbb", "Fresh"),
        song("ccccccccccc", "Disliked", "DISLIKE"),
        {"title": "Gone", "likeStatus": "INDIFFERENT"},
        song("ddddddddddd", "=cmd", artists="Ada"),
    ]
    suggestions = [song("eeeeeeeeeee", "Suggested")]
    client = FakeClient(tracks, suggestions=suggestions, track_count="5")
    with tempfile.TemporaryDirectory() as tmp:
        progress = os.path.join(tmp, "progress.json")
        counts = module.like_playlist(
            client,
            PL,
            dry_run=False,
            delay=0.6,
            limit=None,
            checkpoint=progress,
            sleep=sleeps.append,
            log=logs.append,
        )
        check(client.calls == [(PL, None, False, 0)], client.calls)
        check(client.likes == [("bbbbbbbbbbb", "LIKE"), ("ccccccccccc", "LIKE"), ("ddddddddddd", "LIKE")], client.likes)
        check(counts["tracks"] == 5, counts)
        check(counts["listed"] == 5, counts)
        check(counts["liked"] == 3, counts)
        check(counts["already"] == 1, counts)
        check(counts["skipped"] == 1, counts)
        check(counts["failed"] == 0, counts)
        check(counts["would_like"] == 0, counts)
        check(counts["resumed"] == 0, counts)
        check(sleeps == [0.6, 0.6, 0.6], sleeps)
        saved = json.loads(Path(progress).read_text())
        check(saved["playlistId"] == PL, saved)
        check(saved["liked"] == ["bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"], saved)
        check("eeeeeeeeeee" not in saved["liked"], saved)
        check(any("Suggested" not in line for line in logs), logs)
        text = module.format_summary(counts)
        check("liked  3\n" in text, text)
        check("already liked  1\n" in text, text)
        check("dry run  no\n" in text, text)
        check(SECRET not in text and TOKEN not in text, text)

        again = FakeClient(tracks)
        second = module.like_playlist(
            again,
            PL,
            dry_run=False,
            delay=0,
            limit=20,
            checkpoint=progress,
            sleep=sleeps.append,
            log=logs.append,
        )
        check(again.calls == [(PL, 20, False, 0)], again.calls)
        check(again.likes == [], again.likes)
        check(second["resumed"] == 3, second)
        check(second["already"] == 1, second)

        other = os.path.join(tmp, "other.json")
        Path(other).write_text(json.dumps({"playlistId": "PLyyyyyyyyyyyyyyyyyyyyy", "liked": []}))
        try:
            module.like_playlist(
                FakeClient(tracks),
                PL,
                dry_run=True,
                delay=0,
                limit=None,
                checkpoint=other,
                sleep=sleeps.append,
                log=logs.append,
            )
        except SystemExit as err:
            check("different playlist" in str(err), err)
            check("PLyyyyyyyyyyyyyyyyyyyyy" not in str(err), err)
        else:
            raise SystemExit("mismatched progress file was accepted")

    dry_sleeps = []
    dry_client = FakeClient(tracks, suggestions=suggestions)
    with tempfile.TemporaryDirectory() as tmp:
        progress = os.path.join(tmp, "progress.json")
        dry = module.like_playlist(
            dry_client,
            PL,
            dry_run=True,
            delay=1,
            limit=None,
            checkpoint=progress,
            sleep=dry_sleeps.append,
            log=lambda _line: None,
        )
        check(not os.path.exists(progress), "dry run wrote progress")
    check(dry_client.likes == [], dry_client.likes)
    check(dry["would_like"] == 3, dry)
    check(dry["liked"] == 0, dry)
    check(dry_sleeps == [], dry_sleeps)
    check(dry["progress"] == "not written", dry)


def test_retry(module):
    sleeps = []
    video = "bbbbbbbbbbb"
    client = FakeClient(
        [song(video, "Fresh"), song("ccccccccccc", "Next")],
        failures={
            video: [YTMusicServerError("429 Too Many Requests"), YTMusicServerError("busy")],
            "ccccccccccc": [YTMusicUserError(f"Cookie: {SECRET}")],
        },
    )
    with tempfile.TemporaryDirectory() as tmp:
        progress = os.path.join(tmp, "progress.json")
        counts = module.like_playlist(
            client,
            PL,
            dry_run=False,
            delay=0.2,
            limit=None,
            checkpoint=progress,
            sleep=sleeps.append,
            log=lambda _line: None,
        )
        check(counts["liked"] == 1, counts)
        check(counts["failed"] == 1, counts)
        check(client.likes == [(video, "LIKE")], client.likes)
        check(sleeps[:2] == [2.0, 4.0], sleeps)
        saved = json.loads(Path(progress).read_text())
        check(saved["liked"] == [video], saved)
        check(SECRET not in Path(progress).read_text(), "secret landed in progress")
        summary = module.format_summary(counts)
        check(SECRET not in summary, summary)


def test_export(module):
    tracks = [
        song("aaaaaaaaaaa", 'Say "hi"', artists=[{"name": "Ada"}, {"name": "Bea"}]),
        song("bbbbbbbbbbb", "=cmd", artists="Solo", album=None, duration=""),
        {"title": "Gone", "artists": [], "duration_seconds": 3661},
        song("ccccccccccc", "Kept", duration="1:02:03"),
    ]
    tracks[1]["duration_seconds"] = 65
    client = FakeClient(tracks, suggestions=[song("eeeeeeeeeee", "Suggested")], track_count=4)

    def refuse(*_args, **_kwargs):
        raise AssertionError("export must not like")

    client.rate_song = refuse
    rows = module.export_rows(client, PL, limit=None)
    check(client.calls == [(PL, None, False, 0)], client.calls)
    check(len(rows) == 4, rows)
    check(rows[0]["title"] == 'Say "hi"', rows[0])
    check(rows[0]["artists"] == "Ada, Bea", rows[0])
    check(rows[0]["album"] == "Album", rows[0])
    check(rows[0]["duration"] == "2:58", rows[0])
    check(rows[0]["videoId"] == "aaaaaaaaaaa", rows[0])
    check(rows[0]["url"] == "https://music.youtube.com/watch?v=aaaaaaaaaaa", rows[0])
    check(rows[1]["artists"] == "Solo", rows[1])
    check(rows[1]["album"] == "", rows[1])
    check(rows[1]["duration"] == "1:05", rows[1])
    check(rows[2]["videoId"] == "", rows[2])
    check(rows[2]["url"] == "", rows[2])
    check(rows[2]["duration"] == "1:01:01", rows[2])
    check(rows[3]["duration"] == "1:02:03", rows[3])
    check(all(row["title"] != "Suggested" for row in rows), rows)
    csv_text = module.to_csv(rows)
    check(csv_text.startswith("\ufefftitle,artists,album,duration,videoId,url\n"), csv_text[:40])
    check('"Say ""hi"""' in csv_text, csv_text)
    check("\"'=cmd\"" in csv_text, csv_text)
    parsed = json.loads(module.to_json(rows))
    check(parsed[0]["artists"] == "Ada, Bea", parsed)
    check(module.to_json(rows).endswith("\n"), "json newline")

    with tempfile.TemporaryDirectory() as tmp:
        code, output = quiet_main(
            module,
            ["--auth", "ignored.json", "--playlist", PL, "--out", os.path.join(tmp, "out.csv"), "--format", "both"],
            client=client,
        )
        check(code == 0, code)
        check("tracks  4\n" in output, output)
        check(Path(tmp, "out.csv").read_text(encoding="utf-8").startswith("\ufeff"), "csv missing")
        body = json.loads(Path(tmp, "out.json").read_text(encoding="utf-8"))
        check(body[1]["videoId"] == "bbbbbbbbbbb", body)
        only, _output = quiet_main(
            module,
            ["--auth", "ignored.json", "--playlist", PL, "--out", os.path.join(tmp, "only"), "--format", "json"],
            client=FakeClient([song("aaaaaaaaaaa", "One")]),
        )
        check(only == 0, only)
        check(Path(tmp, "only.json").is_file(), "json missing")
        check(not Path(tmp, "only.csv").exists(), "csv was written")


def test_auth(module):
    with tempfile.TemporaryDirectory() as tmp:
        browser = os.path.join(tmp, "browser.json")
        Path(browser).write_text(json.dumps({"Cookie": SECRET, "X-Goog-AuthUser": "0"}))
        oauth = os.path.join(tmp, "oauth.json")
        Path(oauth).write_text(json.dumps({"access_token": "EXAMPLE", "refresh_token": TOKEN}))
        both = os.path.join(tmp, "both.json")
        Path(both).write_text(json.dumps({"Cookie": SECRET, "refresh_token": TOKEN}))
        check(module.auth_kind(browser) == "browser", "browser")
        check(module.auth_kind(oauth) == "oauth", "oauth")
        try:
            module.auth_kind(both)
        except SystemExit as err:
            check(SECRET not in str(err) and TOKEN not in str(err), err)
        else:
            raise SystemExit("ambiguous auth file accepted")

        created = []

        class YTMusic:
            def __init__(self, auth, user=None, oauth_credentials=None):
                created.append((auth, user, oauth_credentials))

        class OAuthCredentials:
            def __init__(self, client_id, client_secret):
                self.client_id = client_id
                self.client_secret = client_secret

        fake = type(sys)("ytmusicapi")
        fake.YTMusic = YTMusic
        fake.OAuthCredentials = OAuthCredentials
        previous = sys.modules.get("ytmusicapi")
        sys.modules["ytmusicapi"] = fake
        try:
            module.open_client(browser, "", "", "")
            try:
                module.open_client(oauth, "", "", "")
            except SystemExit as err:
                check("YTMUSIC_CLIENT_ID" in str(err), err)
                check(TOKEN not in str(err), err)
            else:
                raise SystemExit("oauth without a client id was accepted")
            module.open_client(oauth, "client-example", "secret-example", "brand")
        finally:
            if previous is None:
                sys.modules.pop("ytmusicapi", None)
            else:
                sys.modules["ytmusicapi"] = previous
        check(created[0][0] == browser, created)
        check(created[0][1] is None, created)
        check(created[0][2] is None, created)
        check(created[1][0] == oauth, created)
        check(created[1][1] == "brand", created)
        check(created[1][2].client_id == "client-example", created)
        check(created[1][2].client_secret == "secret-example", created)
        check(all(SECRET not in str(item) and TOKEN not in str(item) for item in created), created)


def test_cli(module, filename):
    script = str(FOLDER / filename)
    help_run = subprocess.run([sys.executable, script, "--help"], text=True, capture_output=True, check=False)
    check(help_run.returncode == 0, help_run.stderr)
    check("dry-run" in help_run.stdout or "format" in help_run.stdout, help_run.stdout)
    check(SECRET not in help_run.stdout, help_run.stdout)
    missing = subprocess.run(
        [sys.executable, script, "--auth", "missing-browser.json", "--playlist", PL],
        text=True,
        capture_output=True,
        check=False,
    )
    check(missing.returncode != 0, missing.stdout)
    bad = subprocess.run(
        [sys.executable, script, "--auth", "missing-browser.json", "--playlist", "http://music.youtube.com/playlist?list=" + PL],
        text=True,
        capture_output=True,
        check=False,
    )
    check(bad.returncode != 0, "http playlist was accepted")
    check("https" in (bad.stderr + bad.stdout), bad.stderr + bad.stdout)


def test_public():
    files = [
        FOLDER / "like-all.py",
        FOLDER / "export-playlist.py",
        FOLDER / "like-all.json",
        FOLDER / "export-playlist.json",
        ROOT / "README.md",
    ]
    for path in files:
        text = path.read_text(encoding="utf-8")
        for pattern in (r"ya29\.", r"SAPISID", r"__Secure-", r"AIza[0-9A-Za-z_-]{20}", r"@gmail\.com", SECRET, TOKEN):
            check(re.search(pattern, text) is None, f"{path.name} matched {pattern}")
        for found in re.findall(r"PL[A-Za-z0-9_-]{10,}", text):
            check(set(found[2:]) <= set("x"), f"{path.name} has playlist id {found}")
        check("like-all.js" not in text and "export-playlist.js" not in text, path.name)


def test_main_failure_code(module):
    client = FakeClient(
        [song("aaaaaaaaaaa", "Nope")],
        failures={"aaaaaaaaaaa": [YTMusicUserError("no")]},
    )
    with tempfile.TemporaryDirectory() as tmp:
        code, output = quiet_main(
            module,
            ["--auth", "ignored.json", "--playlist", PL, "--checkpoint", os.path.join(tmp, "p.json"), "--delay", "0"],
            client=client,
        )
        check("failed  1\n" in output, output)
    check(code == 1, code)


def main():
    like = load("like-all")
    export = load("export-playlist")
    test_ids(like)
    test_ids(export)
    test_like(like)
    test_retry(like)
    test_main_failure_code(like)
    test_export(export)
    test_auth(like)
    test_auth(export)
    test_cli(like, "like-all.py")
    test_cli(export, "export-playlist.py")
    test_public()
    print("ytmusic ok")


if __name__ == "__main__":
    main()
