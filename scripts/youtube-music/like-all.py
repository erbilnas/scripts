#!/usr/bin/env python3
"""Like every track in a YouTube Music playlist.

Long playlists are virtualized in the browser, so scrolling and clicking
Like drops tracks. This uses ytmusicapi, which pages the private API the
site itself uses, skips tracks already marked LIKE, and can resume.

Create auth once, on your machine. Nothing in this file is a credential.

    pip install "ytmusicapi>=1.11"
    ytmusicapi browser

When it asks, paste the request headers from a logged-in POST to
music.youtube.com (DevTools, Network, filter browse). That writes
browser.json. OAuth is the alternative: ytmusicapi oauth, then
YTMUSIC_CLIENT_ID and YTMUSIC_CLIENT_SECRET from a YouTube Data API
client of type "TVs and Limited Input devices".

    python3 like-all.py --auth browser.json --playlist 'https://music.youtube.com/playlist?list=PLxxxxxxxxxxxxxxxxxxxxxx'
    python3 like-all.py --auth browser.json --playlist PLxxxxxxxxxxxxxxxxxxxxxx --dry-run

The official videos.rate method spends 50 quota units per like, about
200 likes a day on the free quota. This script does not call it.
Liking a song does not add it to your library.
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.parse

# ponytail: five tries, then count the track failed and keep going.
# A few thousand likes should not stop on one gated response. Raise
# ATTEMPTS if a cooldown past the 60s cap becomes normal.
ATTEMPTS = 5
_HOSTS = {"music.youtube.com", "www.youtube.com", "youtube.com", "m.youtube.com"}
_ID = re.compile(r"[A-Za-z0-9_-]{2,80}")
_VIDEO = re.compile(r"[A-Za-z0-9_-]{11}")
_SENSITIVE = re.compile(
    r"(cookie|authorization|sapisid|access_token|refresh_token|bearer\s+\S+)",
    re.IGNORECASE,
)
_RETRYABLE = {"YTMusicServerError", "YTMusicGatedError", "ConnectionError", "TimeoutError"}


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


def retryable(exc):
    name = type(exc).__name__
    if name == "YTMusicUserError":
        return False
    if name in _RETRYABLE or name.endswith("Timeout"):
        return True
    text = str(exc).lower()
    return "429" in text or "too many requests" in text or "rate limit" in text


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


def video_id_of(track):
    raw = track.get("videoId")
    if not isinstance(raw, str):
        return ""
    raw = raw.strip()
    if not _VIDEO.fullmatch(raw):
        return ""
    return raw


def label_of(track, video_id):
    title = plain(track.get("title")) or video_id or "untitled"
    if len(title) > 120:
        return title[:120] + "..."
    return title


def load_checkpoint(path, playlist):
    if not os.path.exists(path):
        return set()
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError):
        raise SystemExit(f"Progress file is unreadable: {path}") from None
    if not isinstance(data, dict):
        raise SystemExit(f"Progress file is unreadable: {path}")
    if data.get("playlistId") != playlist:
        raise SystemExit(
            "Progress file is for a different playlist. Pass another --checkpoint path, or remove this file."
        )
    liked = data.get("liked")
    if not isinstance(liked, list) or any(not isinstance(item, str) for item in liked):
        raise SystemExit(f"Progress file is unreadable: {path}")
    return set(liked)


def save_checkpoint(path, playlist, liked):
    parent = os.path.dirname(path)
    if parent and not os.path.isdir(parent):
        raise SystemExit(f"Progress directory does not exist: {parent}")
    payload = json.dumps({"playlistId": playlist, "liked": sorted(liked)}, indent=2) + "\n"
    temporary = path + ".tmp"
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
    except Exception:
        if os.path.exists(temporary):
            os.unlink(temporary)
        raise
    os.replace(temporary, path)


def like_one(client, video_id, sleep):
    wait = 2.0
    last = "like failed"
    for attempt in range(1, ATTEMPTS + 1):
        try:
            client.rate_song(video_id, "LIKE")
            return None
        except Exception as exc:
            last = safe_error(exc)
            if not retryable(exc) or attempt == ATTEMPTS:
                return last
            sleep(wait)
            wait = min(60.0, wait * 2)
    return last


def like_playlist(client, playlist, *, dry_run, delay, limit, checkpoint, sleep, log):
    done = load_checkpoint(checkpoint, playlist)
    payload = fetch_playlist(client, playlist, limit)
    tracks = payload["tracks"]
    total = len(tracks)
    log(f"fetched  {total}")
    liked = already = resumed = skipped = failed = would = 0
    try:
        for index, track in enumerate(tracks, start=1):
            prefix = f"{index}/{total}"
            if not isinstance(track, dict):
                skipped += 1
                log(f"{prefix} skipped")
                continue
            video_id = video_id_of(track)
            title = label_of(track, video_id)
            if not video_id:
                skipped += 1
                log(f"{prefix} skipped  {title}")
                continue
            if track.get("likeStatus") == "LIKE":
                already += 1
                log(f"{prefix} already liked  {title}")
                continue
            if video_id in done:
                resumed += 1
                log(f"{prefix} resumed  {title}")
                continue
            if dry_run:
                would += 1
                log(f"{prefix} would like  {title}")
                continue
            error = like_one(client, video_id, sleep)
            if error:
                failed += 1
                log(f"{prefix} failed  {title}")
            else:
                liked += 1
                done.add(video_id)
                save_checkpoint(checkpoint, playlist, done)
                log(f"{prefix} liked  {title}")
            if delay > 0:
                sleep(delay)
    except KeyboardInterrupt:
        raise SystemExit("Stopped. Run the same command to continue.") from None
    if not dry_run:
        save_checkpoint(checkpoint, playlist, done)
    return {
        "tracks": total,
        "listed": listed_count(payload),
        "liked": liked,
        "already": already,
        "resumed": resumed,
        "skipped": skipped,
        "failed": failed,
        "would_like": would,
        "dry_run": dry_run,
        "progress": "not written" if dry_run else checkpoint,
    }


def format_summary(counts):
    listed = counts["listed"]
    lines = [
        f"tracks  {counts['tracks']}",
        f"listed  {'unknown' if listed is None else listed}",
        f"liked  {counts['liked']}",
        f"already liked  {counts['already']}",
        f"resumed  {counts['resumed']}",
        f"skipped  {counts['skipped']}",
        f"failed  {counts['failed']}",
        f"would like  {counts['would_like']}",
        f"dry run  {'yes' if counts['dry_run'] else 'no'}",
        f"progress  {counts['progress']}",
    ]
    return "\n".join(lines) + "\n"


def parse_args(argv):
    parser = argparse.ArgumentParser(
        description="Like every track in a YouTube Music playlist.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "examples:\n"
            "  python3 like-all.py --auth browser.json --playlist "
            "'https://music.youtube.com/playlist?list=PLxxxxxxxxxxxxxxxxxxxxxx'\n"
            "  python3 like-all.py --auth browser.json --playlist PLxxxxxxxxxxxxxxxxxxxxxx --dry-run\n"
        ),
    )
    parser.add_argument("--auth", required=True, help="Path to browser.json or oauth.json. Never commit this file.")
    parser.add_argument(
        "--playlist",
        required=True,
        help="Playlist URL or id. Example: https://music.youtube.com/playlist?list=PLxxxxxxxxxxxxxxxxxxxxxx",
    )
    parser.add_argument("--dry-run", action="store_true", help="Show what would be liked and change nothing.")
    parser.add_argument("--delay", type=float, default=0.6, help="Seconds to wait after each like attempt. Default: 0.6.")
    parser.add_argument("--limit", type=int, default=None, help="Stop after this many tracks. Default: the whole playlist.")
    parser.add_argument(
        "--checkpoint",
        default=".ytmusic-like-progress.json",
        help="Where confirmed likes are stored. Default: .ytmusic-like-progress.json",
    )
    parser.add_argument("--client-id", default="", help="OAuth client id. Prefer the YTMUSIC_CLIENT_ID environment variable.")
    parser.add_argument(
        "--client-secret",
        default="",
        help="OAuth client secret. Prefer the YTMUSIC_CLIENT_SECRET environment variable.",
    )
    parser.add_argument("--user", default="", help="Brand account id, if needed. Or set YTMUSIC_USER.")
    return parser.parse_args(argv)


def main(argv=None, client=None, sleep=None):
    if sleep is None:
        sleep = time.sleep
    args = parse_args(argv)
    if args.delay < 0:
        raise SystemExit("Delay must be zero or greater.")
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

    def log(message):
        sys.stderr.write(message + "\n")

    counts = like_playlist(
        client,
        playlist,
        dry_run=args.dry_run,
        delay=args.delay,
        limit=args.limit,
        checkpoint=args.checkpoint,
        sleep=sleep,
        log=log,
    )
    sys.stdout.write(format_summary(counts))
    return 1 if counts["failed"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
