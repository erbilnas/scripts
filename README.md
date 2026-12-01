# scripts

Small useful scripts by [Erbil Nas](https://erbilnas.com), published at [scripts.erbilnas.com](https://scripts.erbilnas.com).

The site is static. Each script is a file on disk, and a build step turns the files into HTML. There is no backend.

## Add a script

Create a folder under `scripts/` if you need a new group, then add two files with the same basename. The source can be `.js`, `.py`, or `.sh`:

```
scripts/<group>/<name>.js
scripts/<group>/<name>.json
```

The source is served unchanged at `/scripts/<group>/<name>.js` (or `.py` / `.sh`). The JSON describes the page:

| Field | What it is |
| --- | --- |
| `title` | Full name, used in the browser tab and social cards |
| `headline` | One or two lines. The second line is set in italic |
| `summary` | One sentence on the index |
| `description` | The longer paragraph on the script page |
| `kind` | Where it runs, such as `Console`, `Userscript`, `CLI`, or `Shell` |
| `surface` | The product it belongs to, such as `YouTube Music` |
| `shelf` | The index group, such as `YouTube Music` or `Games` |
| `order` | Optional integer. Lower comes first inside the shelf |
| `added` | `YYYY-MM-DD` |
| `usageLead` | The heading above the steps |
| `usage` | Steps, each with `lead` and `text` |
| `caveatLead` | The heading above the caveats |
| `caveats` | Short paragraphs |

An optional image at `src/og/<group>--<name>.jpg` (1200×630) is used for that page's social card. Without one, the page uses `src/og.jpg`.

Then rebuild. A file under `scripts/` without a sibling JSON fails the build. Tests live in `tests/` and are not published.

## Run locally

Node 22 or newer.

```bash
node build.mjs
python3 -m http.server -d dist 8080
```

Open http://127.0.0.1:8080.

The first build downloads [Sentient](https://www.fontshare.com/fonts/sentient) (Indian Type Foundry, via Fontshare) into `.cache/fonts` and copies it into `dist/fonts`. Those files are not in git. The ITF Free Font License allows this site to host the font, and does not allow publishing the font files themselves in a repository. Later builds reuse the cache.

## Docker

Coolify builds this Dockerfile on the same Hetzner box as the portfolio. The image is `nginx:alpine`, listening on port 80. No environment variables.

```bash
docker build -t scripts .
docker run --rm -p 8080:80 scripts
```

HTML is cached for 5 minutes, CSS, JavaScript, Python, and shell for an hour, fonts and images for 7 days. Text responses are gzipped. `.py` and `.sh` are served as plain text.

In Coolify, choose the Dockerfile build, set the port to 80, and point `scripts.erbilnas.com` at the container.

## Scripts

Nothing here is personal. Hosts, keys, and ids are read from the environment, a prompt, or a flag when you run the script. The placeholder host is `https://teslamate.example.com`. YouTube Music auth (`browser.json`, `oauth.json`) stays on your machine. The placeholder playlist id is `PLxxxxxxxxxxxxxxxxxxxxxx`.

- [YouTube Music: like every song in a playlist](scripts/youtube-music/like-all.py). `python3 like-all.py --auth browser.json --playlist 'https://music.youtube.com/playlist?list=PLxxxxxxxxxxxxxxxxxxxxxx'`. Songs already liked are skipped. `--dry-run` changes nothing.
- [YouTube Music: export a playlist](scripts/youtube-music/export-playlist.py). Same auth file. Writes CSV and JSON for every track the API returns. No scrolling.
- [Steam and Epic price helper](scripts/games/store-helper.js). A Tampermonkey or Violentmonkey userscript. The IsThereAnyDeal key is optional and never stored in the file.
- [HowLongToBeat backlog export](scripts/games/backlog.js). Paste it into the console on your games list.
- [TeslaMate monthly summary](scripts/teslamate/monthly.py). `TESLAMATE_URL=https://teslamate.example.com python3 monthly.py --month 2026-11`. It only GETs drives and charges.
- [X export](scripts/x/export-posts.js). Paste it into the console on bookmarks or a profile. It reads the posts the page has drawn.
- [GitHub stale repositories](scripts/github/stale-repos.sh). `./stale-repos.sh octocat` lists them. `--archive` asks before each `gh repo archive`.

`tests/teslamate_monthly_test.py`, `tests/ytmusic_test.py`, and `tests/stale_repos_test.sh` run the command-line scripts against local stand-ins.
