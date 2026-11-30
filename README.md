# scripts

Small useful scripts by [Erbil Nas](https://erbilnas.com), published at [scripts.erbilnas.com](https://scripts.erbilnas.com).

The site is static. Each script is a file on disk, and a build step turns the files into HTML. There is no backend.

## Add a script

Create a folder under `scripts/` if you need a new group, then add two files with the same basename:

```
scripts/<group>/<name>.js
scripts/<group>/<name>.json
```

`like-all.js` is served unchanged at `/scripts/<group>/<name>.js`. The JSON describes the page:

| Field | What it is |
| --- | --- |
| `title` | Full name, used in the browser tab and social cards |
| `headline` | One or two lines. The second line is set in italic |
| `summary` | One sentence on the index |
| `description` | The longer paragraph on the script page |
| `kind` | Where it runs, such as `Console` |
| `surface` | The product it belongs to, such as `YouTube Music` |
| `added` | `YYYY-MM-DD`. Newest first |
| `usageLead` | The heading above the steps |
| `usage` | Steps, each with `lead` and `text` |
| `caveatLead` | The heading above the caveats |
| `caveats` | Short paragraphs |

An optional image at `src/og/<group>--<name>.jpg` (1200×630) is used for that page's social card. Without one, the page uses `src/og.jpg`.

Then rebuild.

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

HTML is cached for 5 minutes, CSS and JavaScript for an hour, fonts and images for 7 days. Text responses are gzipped.

In Coolify, choose the Dockerfile build, set the port to 80, and point `scripts.erbilnas.com` at the container.

## First script

[YouTube Music: like every song in a playlist](scripts/youtube-music/like-all.js). Open a playlist on music.youtube.com in a desktop browser, paste the script into the DevTools console, and leave the tab in front. Running it again is safe: songs that are already liked are skipped. It is unofficial and can break if YouTube changes the page.
