#!/usr/bin/env python3
"""Export a YouTube Music playlist to CSV and JSON.

The playlist page only draws a slice of a long list. This uses ytmusicapi,
which pages the private API until every track is returned, and writes
title, artists, album, duration, video id, and watch URL. It does not
like, unlike, or edit anything.

Create auth once, on your machine. Nothing in this file is a credential.

    pip install "ytmusicapi>=1.11"
    ytmusicapi browser

When it asks, paste the request headers from a logged-in POST to
music.youtube.com (DevTools, Network, filter browse). That writes
browser.json. OAuth is the alternative: ytmusicapi oauth, then
YTMUSIC_CLIENT_ID and YTMUSIC_CLIENT_SECRET from a YouTube Data API
client of type "TVs and Limited Input devices".

    python3 export-playlist.py --auth browser.json --playlist 'https://music.youtube.com/playlist?list=PLxxxxxxxxxxxxxxxxxxxxxx'

The files are youtube-music-playlist.csv and youtube-music-playlist.json
unless you pass --out. CSV cells that start with =, +, -, or @ are
prefixed so a spreadsheet does not treat them as formulas.
"""

import argparse
import json
import os
import re
import sys
import urllib.parse

_HOSTS = {"music.youtube.com", "www.youtube.com", "youtube.com", "m.youtube.com"}
_ID = re.compile(r"[A-Za-z0-9_-]{2,80}")
_VIDEO = re.compile(r"[A-Za-z0-9_-]{11}")
_SENSITIVE = re.compile(
    r"(cookie|authorization|sapisid|access_token|refresh_token|bearer\s+\S+)",
    re.IGNORECASE,
)
COLUMNS = ("title", "artists", "album", "duration", "videoId", "url")
WATCH = "https://music.youtube.com/watch?v="


def playlist_id(value):
    raw = value.strip()
    if not raw:
        raise SystemExit("Pass a playlist URL or id.")
    if "://" in raw or raw.startswith(tuple(_HOSTS)):
        if "://" not in raw:
            raw = "https://" + raw
        parts = urllib.parse.urlsplit(raw)
        if parts.scheme != "https":
            raise SystemExit("Playlist URL must be https.")
        host = (parts.hostname or "").lower()
        if host not in _HOSTS:
            raise SystemExit("Playlist URL must be on music.youtube.com or youtube.com.")
        query = urllib.parse.parse_qs(parts.query)
        if "list" in query:
            listed = query["list"][0].strip()
            if not listed:
                raise SystemExit("Playlist URL has no list id.")
            return _bare_id(listed)
        segment = parts.path.rstrip("/").split("/")[-1] if parts.path else ""
        if segment.startswith("VL"):
            return _bare_id(segment)
        raise SystemExit("Playlist URL has no list id.")
    return _bare_id(raw)


def _bare_id(value):
    if value.startswith("VL") and len(value) > 2:
        value = value[2:]
    if not _ID.fullmatch(value):
        raise SystemExit("Playlist id must be letters, digits, underscore, or hyphen.")
    return value


def auth_kind(path):
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except OSError:
        raise SystemExit(f"Could not read auth file: {path}") from None
    except json.JSONDecodeError:
        raise SystemExit("Auth file is not JSON. Create it with `ytmusicapi browser` or `ytmusicapi oauth`.") from None
    if not isinstance(data, dict):
        raise SystemExit("Auth file must be a JSON object from `ytmusicapi browser` or `ytmusicapi oauth`.")
    keys = {key.lower() for key in data}
    oauth = "refresh_token" in keys or "access_token" in keys
    browser = "cookie" in keys
    if browser and not oauth:
        return "browser"
    if oauth and not browser:
        return "oauth"
    raise SystemExit("Auth file was not recognized. Use `ytmusicapi browser` or `ytmusicapi oauth`.")


def open_client(path, client_id, client_secret, user):
    kind = auth_kind(path)
    try:
        # Late import: --help and the unit tests run without the package installed.
        import ytmusicapi
    except ImportError:
        raise SystemExit('Install ytmusicapi: pip install "ytmusicapi>=1.11"') from None
    account = user.strip() or None
    if kind == "oauth":
        if not client_id.strip() or not client_secret.strip():
            raise SystemExit(
                "This auth file is OAuth. Set YTMUSIC_CLIENT_ID and YTMUSIC_CLIENT_SECRET, "
                "or pass --client-id and --client-secret."
            )
        creds = ytmusicapi.OAuthCredentials(client_id=client_id, client_secret=client_secret)
        return ytmusicapi.YTMusic(path, user=account, oauth_credentials=creds)
    return ytmusicapi.YTMusic(path, user=account)


def safe_error(exc):
    text = " ".join(str(exc).split()) or type(exc).__name__
    if _SENSITIVE.search(text):
        return "request failed"
    if len(text) > 180:
        return text[:180] + "..."
    return text


def fetch_playlist(client, playlist, limit):
    try:
        payload = client.get_playlist(playlist, limit=limit, related=False, suggestions_limit=0)
    except Exception as exc:
        raise SystemExit(f"Could not read the playlist: {safe_error(exc)}") from None
    if not isinstance(payload, dict) or not isinstance(payload.get("tracks"), list):
        raise SystemExit("Playlist response had no track list.")
    return payload


def listed_count(payload):
    value = payload.get("trackCount")
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def plain(value):
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())


def artists_of(track):
    artists = track.get("artists")
    if isinstance(artists, str):
        return plain(artists)
    if not isinstance(artists, list):
        return ""
    names = []
    for artist in artists:
        if isinstance(artist, dict):
            name = plain(artist.get("name"))
        else:
            name = plain(artist)
        if name:
            names.append(name)
    return ", ".join(names)


def album_of(track):
    album = track.get("album")
    if isinstance(album, dict):
        return plain(album.get("name"))
    return plain(album)


def duration_of(track):
    cleaned = plain(track.get("duration"))
    if cleaned:
        return cleaned
    seconds = track.get("duration_seconds")
    if isinstance(seconds, bool) or not isinstance(seconds, (int, float)):
        return ""
    total = int(seconds)
    if total < 0:
        return ""
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    if hours:
        return f"{hours}:{minutes:02d}:{secs:02d}"
    return f"{minutes}:{secs:02d}"


def video_id_of(track):
    raw = track.get("videoId")
    if not isinstance(raw, str):
        return ""
    raw = raw.strip()
    if not _VIDEO.fullmatch(raw):
        return ""
    return raw


def row_of(track):
    video_id = video_id_of(track)
    return {
        "title": plain(track.get("title")),
        "artists": artists_of(track),
        "album": album_of(track),
        "duration": duration_of(track),
        "videoId": video_id,
        "url": WATCH + video_id if video_id else "",
    }


def rows_from(payload):
    rows = []
    for track in payload["tracks"]:
        if isinstance(track, dict):
            rows.append(row_of(track))
    return rows


def export_rows(client, playlist, limit=None):
    return rows_from(fetch_playlist(client, playlist, limit))


def csv_cell(value):
    text = "" if value is None else str(value)
    if text[:1] in "=+-@\t\r":
        text = "'" + text
    return '"' + text.replace('"', '""') + '"'


def to_csv(rows):
    lines = [",".join(COLUMNS)]
    for row in rows:
        lines.append(",".join(csv_cell(row[column]) for column in COLUMNS))
    return "\ufeff" + "\n".join(lines) + "\n"


def to_json(rows):
    return json.dumps(rows, ensure_ascii=False, indent=2) + "\n"


def output_base(path):
    lower = path.lower()
    for ext in (".csv", ".json"):
        if lower.endswith(ext):
            return path[: -len(ext)]
    return path


def write_text(path, text):
    parent = os.path.dirname(path)
    if parent and not os.path.isdir(parent):
        raise SystemExit(f"Output directory does not exist: {parent}")
    temporary = path + ".tmp"
    try:
        with open(temporary, "w", encoding="utf-8", newline="") as handle:
            handle.write(text)
        os.replace(temporary, path)
    except Exception:
        if os.path.exists(temporary):
            os.unlink(temporary)
        raise


def format_summary(count, listed, csv_path, json_path):
    lines = [
        f"tracks  {count}",
        f"listed  {'unknown' if listed is None else listed}",
        f"csv  {csv_path or 'not written'}",
        f"json  {json_path or 'not written'}",
    ]
    return "\n".join(lines) + "\n"


def parse_args(argv):
    parser = argparse.ArgumentParser(
        description="Export a YouTube Music playlist to CSV and JSON.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "examples:\n"
            "  python3 export-playlist.py --auth browser.json --playlist "
            "'https://music.youtube.com/playlist?list=PLxxxxxxxxxxxxxxxxxxxxxx'\n"
            "  python3 export-playlist.py --auth browser.json --playlist PLxxxxxxxxxxxxxxxxxxxxxx "
            "--format csv --out playlist.csv\n"
        ),
    )
    parser.add_argument("--auth", required=True, help="Path to browser.json or oauth.json. Never commit this file.")
    parser.add_argument(
        "--playlist",
        required=True,
        help="Playlist URL or id. Example: https://music.youtube.com/playlist?list=PLxxxxxxxxxxxxxxxxxxxxxx",
    )
    parser.add_argument(
        "--out",
        default="youtube-music-playlist",
        help="Output path without an extension. Default: youtube-music-playlist",
    )
    parser.add_argument("--format", choices=("both", "csv", "json"), default="both", help="csv, json, or both. Default: both.")
    parser.add_argument("--limit", type=int, default=None, help="Stop after this many tracks. Default: the whole playlist.")
    parser.add_argument("--client-id", default="", help="OAuth client id. Prefer the YTMUSIC_CLIENT_ID environment variable.")
    parser.add_argument(
        "--client-secret",
        default="",
        help="OAuth client secret. Prefer the YTMUSIC_CLIENT_SECRET environment variable.",
    )
    parser.add_argument("--user", default="", help="Brand account id, if needed. Or set YTMUSIC_USER.")
    return parser.parse_args(argv)


def main(argv=None, client=None):
    args = parse_args(argv)
    if args.limit is not None and args.limit < 1:
        raise SystemExit("Limit must be a positive integer.")
    playlist = playlist_id(args.playlist)
    if client is None:
        if args.auth == "-":
            raise SystemExit("Pass the auth file path, not stdin.")
        if not os.path.isfile(args.auth):
            raise SystemExit(f"Auth file not found: {args.auth}")
        client_id = (args.client_id or os.environ.get("YTMUSIC_CLIENT_ID", "")).strip()
        client_secret = (args.client_secret or os.environ.get("YTMUSIC_CLIENT_SECRET", "")).strip()
        user = (args.user or os.environ.get("YTMUSIC_USER", "")).strip()
        client = open_client(args.auth, client_id, client_secret, user)
    sys.stderr.write("reading playlist\n")
    payload = fetch_playlist(client, playlist, args.limit)
    rows = rows_from(payload)
    sys.stderr.write(f"fetched  {len(rows)}\n")
    base = output_base(args.out)
    csv_path = ""
    json_path = ""
    if args.format in ("both", "csv"):
        csv_path = base + ".csv"
        write_text(csv_path, to_csv(rows))
    if args.format in ("both", "json"):
        json_path = base + ".json"
        write_text(json_path, to_json(rows))
    sys.stdout.write(format_summary(len(rows), listed_count(payload), csv_path, json_path))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
