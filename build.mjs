import { mkdir, readFile, readdir, writeFile, copyFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, "dist");
const origin = "https://scripts.erbilnas.com";

const fonts = [
  {
    file: "sentient-regular.woff2",
    url: "https://cdn.fontshare.com/wf/RVTZPYAA57KV4AMXRX7ZIPJXSTYCRP7A/36OUS5CBIXRKI2QU7G7OUHOK7HHA53Y2/SIH66VPT4WS2HIF5PEJNDU4INNUF54LG.woff2",
  },
  {
    file: "sentient-italic.woff2",
    url: "https://cdn.fontshare.com/wf/4TG2NXNCK3NYD52NRNOLGWJCNXGCHXS7/AEJBCSB5ILRV44ECPQW4TDSOEVQONWSQ/VLFJG7GKGM3UAH53OH7GOU7MPNJDZTJR.woff2",
  },
];

const KEYWORDS = new Set(
  "const let var async await if else while for of in return new function continue break try catch throw typeof instanceof class this true false null undefined yield case switch default do import export from void delete".split(
    " ",
  ),
);

const EXPR_KEYWORDS = new Set(
  "return throw case typeof new void delete await yield instanceof in of else do if while for catch switch".split(
    " ",
  ),
);

const esc = (value) =>
  value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default: {
        const never = ch;
        throw new Error(`unescaped ${never}`);
      }
    }
  });

function highlight(src) {
  const lines = [[]];
  const push = (type, text) => {
    const line = lines[lines.length - 1];
    const last = line[line.length - 1];
    if (last && last.type === type) last.text += text;
    else line.push({ type, text });
  };

  let i = 0;
  let mode = "code";
  let expect = true;
  let brace = 0;
  let regexClass = false;

  const identStart = (ch) => /[A-Za-z_$]/.test(ch);
  const identChar = (ch) => /[A-Za-z0-9_$]/.test(ch);

  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === "\n") {
      if (mode === "linecomment") mode = "code";
      lines.push([]);
      i += 1;
      continue;
    }

    if (mode === "linecomment") {
      push("c", ch);
      i += 1;
      continue;
    }

    if (mode === "block") {
      if (ch === "*" && next === "/") {
        push("c", "*/");
        i += 2;
        mode = "code";
        expect = false;
      } else {
        push("c", ch);
        i += 1;
      }
      continue;
    }

    if (mode === "sq" || mode === "dq" || mode === "tmpl") {
      const quote = mode === "sq" ? "'" : mode === "dq" ? '"' : "`";
      if (ch === "\\") {
        push("s", next === undefined ? ch : ch + next);
        i += next === undefined ? 1 : 2;
        continue;
      }
      if (mode === "tmpl" && ch === "$" && next === "{") {
        push("s", "${");
        i += 2;
        mode = "texpr";
        brace = 1;
        expect = true;
        continue;
      }
      if (ch === quote) {
        push("s", ch);
        i += 1;
        mode = "code";
        expect = false;
        continue;
      }
      push("s", ch);
      i += 1;
      continue;
    }

    if (mode === "regex") {
      if (ch === "\\") {
        push("r", next === undefined ? ch : ch + next);
        i += next === undefined ? 1 : 2;
        continue;
      }
      if (ch === "[" && !regexClass) regexClass = true;
      else if (ch === "]" && regexClass) regexClass = false;
      push("r", ch);
      i += 1;
      if (ch === "/" && !regexClass) {
        while (i < src.length && /[a-z]/i.test(src[i])) {
          push("r", src[i]);
          i += 1;
        }
        mode = "code";
        expect = false;
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      push("c", "//");
      i += 2;
      mode = "linecomment";
      continue;
    }
    if (ch === "/" && next === "*") {
      push("c", "/*");
      i += 2;
      mode = "block";
      continue;
    }
    if (ch === "/" && expect) {
      push("r", "/");
      i += 1;
      mode = "regex";
      regexClass = false;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      push("s", ch);
      i += 1;
      mode = ch === "'" ? "sq" : ch === '"' ? "dq" : "tmpl";
      continue;
    }
    if (ch === " " || ch === "\t") {
      push("p", ch);
      i += 1;
      continue;
    }
    if (identStart(ch)) {
      let j = i + 1;
      while (j < src.length && identChar(src[j])) j += 1;
      const word = src.slice(i, j);
      let k = j;
      while (src[k] === " " || src[k] === "\t") k += 1;
      const isCall = src[k] === "(" && !KEYWORDS.has(word);
      if (KEYWORDS.has(word)) {
        push("k", word);
        expect = EXPR_KEYWORDS.has(word);
      } else if (isCall) {
        push("f", word);
        expect = false;
      } else {
        push("p", word);
        expect = false;
      }
      i = j;
      continue;
    }
    if (ch === "-" && expect && next >= "0" && next <= "9") {
      let j = i + 1;
      while (j < src.length && /[0-9a-fxA-F_.]/.test(src[j])) j += 1;
      push("n", src.slice(i, j));
      expect = false;
      i = j;
      continue;
    }
    if ((ch >= "0" && ch <= "9") || (ch === "." && next >= "0" && next <= "9" && expect)) {
      let j = i + 1;
      while (j < src.length && /[0-9a-fxA-F_.]/.test(src[j])) j += 1;
      push("n", src.slice(i, j));
      expect = false;
      i = j;
      continue;
    }

    push("p", ch);
    if (mode === "texpr") {
      if (ch === "{") brace += 1;
      else if (ch === "}") {
        brace -= 1;
        if (brace === 0) {
          mode = "tmpl";
          expect = false;
          i += 1;
          continue;
        }
      }
    }
    if ("([{=,:;?+-*%&|!~^<>/".includes(ch)) expect = true;
    else if (ch === "." || ch === ")" || ch === "]" || ch === "}") expect = false;
    i += 1;
  }

  if (lines.length > 0 && lines[lines.length - 1].length === 0) lines.pop();
  return lines;
}

function renderCode(lines) {
  return lines
    .map((tokens, index) => {
      const body = tokens
        .map((token) =>
          token.type === "p" ? esc(token.text) : `<span class="${token.type}">${esc(token.text)}</span>`,
        )
        .join("");
      return `<div class="row"><span class="ln">${index + 1}</span><span class="src">${body}</span></div>`;
    })
    .join("");
}

function reconstruct(lines) {
  return lines.map((tokens) => tokens.map((token) => token.text).join("")).join("\n");
}

function assertHighlight() {
  const sample = "const a = /foo/; // hi\nconst b = `x ${1 + 2} y`;\n";
  const lines = highlight(sample);
  const text = reconstruct(lines);
  if (text !== sample.replace(/\n$/, "")) {
    throw new Error("highlighter dropped characters on the sample");
  }
  const flat = lines.flat();
  const has = (type, value) => flat.some((token) => token.type === type && token.text.includes(value));
  if (!has("k", "const") || !has("r", "foo") || !has("c", "hi") || !has("s", "x ") || !has("n", "1")) {
    throw new Error("highlighter missed a token class");
  }
}

function headline(lines) {
  return lines
    .map((line, index) => (index === 1 ? `<em>${esc(line)}</em>` : esc(line)))
    .join("<br>");
}

function arrow() {
  return `<svg class="arrow" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M5 14.5 L14.5 5 M8.2 5 H14.5 V11.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function shell({ title, description, canonicalPath, ogImage, bodyClass, main }) {
  const url = `${origin}${canonicalPath}`;
  const home = bodyClass === "home";
  const mark = home
    ? `<h1 class="mark"><a href="/">scripts</a></h1>`
    : `<a class="mark" href="/">scripts</a>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<meta name="theme-color" content="#14110e">
<meta property="og:type" content="website">
<meta property="og:site_name" content="scripts">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${origin}${ogImage}">
<meta property="og:image:alt" content="${esc(title)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${origin}${ogImage}">
<link rel="icon" href="/favicon.png" type="image/png" sizes="64x64">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/site.css">
</head>
<body class="${bodyClass}">
<a class="skip" href="#content">Skip to content</a>
<div class="frame">
<header class="mast">
${mark}
<nav aria-label="Elsewhere">
<a href="https://erbilnas.com">erbilnas.com</a>
<a href="https://github.com/erbilnas/scripts">GitHub</a>
</nav>
</header>
<main id="content">
${main}
</main>
<footer class="foot">
<p>Kept by <a href="https://erbilnas.com">Erbil Nas</a>. Code on <a href="https://github.com/erbilnas/scripts">GitHub</a>.</p>
</footer>
</div>
<script src="/site.js" defer></script>
</body>
</html>
`;
}

function requireFields(meta, file, fields) {
  for (const field of fields) {
    if (meta[field] === undefined) throw new Error(`${file} is missing ${field}`);
  }
}

async function loadScripts() {
  const groupDir = path.join(root, "scripts");
  const groups = (await readdir(groupDir, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  const scripts = [];
  for (const group of groups) {
    const folder = path.join(groupDir, group.name);
    const files = await readdir(folder);
    for (const file of files) {
      if (!file.endsWith(".js")) continue;
      const base = file.slice(0, -3);
      const metaPath = path.join(folder, `${base}.json`);
      const sourcePath = path.join(folder, file);
      const meta = JSON.parse(await readFile(metaPath, "utf8"));
      requireFields(meta, metaPath, [
        "title",
        "headline",
        "summary",
        "description",
        "kind",
        "surface",
        "added",
        "usageLead",
        "usage",
        "caveatLead",
        "caveats",
      ]);
      if (!Array.isArray(meta.headline) || meta.headline.length < 1 || meta.headline.length > 2) {
        throw new Error(`${metaPath} headline must be one or two lines`);
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.added)) throw new Error(`${metaPath} added must be YYYY-MM-DD`);
      const source = await readFile(sourcePath);
      const slug = `${group.name}/${base}`;
      scripts.push({
        slug,
        group: group.name,
        base,
        meta,
        source,
        text: source.toString("utf8"),
      });
    }
  }
  scripts.sort((a, b) => (a.meta.added < b.meta.added ? 1 : a.meta.added > b.meta.added ? -1 : a.slug.localeCompare(b.slug)));
  return scripts;
}

function entryHtml(script, index) {
  const number = String(index + 1).padStart(2, "0");
  const lines = script.text.replace(/\n$/, "").split("\n").length;
  return `<a class="entry" href="/${script.slug}/">
<span class="num">${number}</span>
<span class="entry-body">
<h2>${headline(script.meta.headline)}</h2>
<p class="lede">${esc(script.meta.summary)}</p>
<p class="facts">${esc(script.meta.kind)} · ${esc(script.meta.surface)} · ${lines} lines</p>
<span class="go">Read the script ${arrow()}</span>
</span>
</a>`;
}

function scriptPage(script) {
  const lines = highlight(script.text);
  const shown = reconstruct(lines);
  const expected = script.text.replace(/\n$/, "");
  if (shown !== expected) throw new Error(`highlighter changed ${script.slug}`);
  const steps = script.meta.usage
    .map(
      (step) =>
        `<li><span class="lead">${esc(step.lead)}</span><span class="rest">${esc(step.text)}</span></li>`,
    )
    .join("");
  const caveats = script.meta.caveats.map((item) => `<p>${esc(item)}</p>`).join("");
  const lineCount = expected.split("\n").length;
  const payload = JSON.stringify(script.text).replace(/</g, "\\u003c");
  const og = `/og/${script.slug.replaceAll("/", "--")}.jpg`;
  const main = `<p class="back"><a href="/">All scripts</a></p>
<h1>${headline(script.meta.headline)}</h1>
<p class="lede">${esc(script.meta.description)}</p>
<p class="facts">${esc(script.meta.kind)} · ${esc(script.meta.surface)} · ${lineCount} lines</p>
<h2 class="section">${esc(script.meta.usageLead)}</h2>
<ol class="steps">${steps}</ol>
<h2 class="section">${esc(script.meta.caveatLead)}</h2>
<div class="caveats">${caveats}</div>
<div class="listing" translate="no">
<div class="listing-bar">
<span class="file">${esc(script.base)}.js</span>
<a href="/scripts/${script.slug}.js">Raw file</a>
<button type="button" class="copy" data-copy aria-live="polite">Copy</button>
</div>
<div class="listing-scroll">${renderCode(lines)}</div>
</div>
<script type="application/json" id="source">${payload}</script>`;
  return shell({
    title: `${script.meta.title} · Scripts`,
    description: script.meta.summary,
    canonicalPath: `/${script.slug}/`,
    ogImage: og,
    bodyClass: "doc",
    main,
  });
}

async function ensureFont(font) {
  const cache = path.join(root, ".cache", "fonts", font.file);
  const dest = path.join(dist, "fonts", font.file);
  let bytes;
  try {
    bytes = await readFile(cache);
    if (bytes.subarray(0, 4).toString("ascii") !== "wOF2") bytes = null;
  } catch {
    bytes = null;
  }
  if (!bytes) {
    const response = await fetch(font.url);
    if (!response.ok) throw new Error(`font download failed: ${font.file} (${response.status})`);
    bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.subarray(0, 4).toString("ascii") !== "wOF2") {
      throw new Error(`font download was not a woff2: ${font.file}`);
    }
    await mkdir(path.dirname(cache), { recursive: true });
    await writeFile(cache, bytes);
  }
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, bytes);
}

async function copyStatic() {
  const files = [
    "site.css",
    "site.js",
    "noise.png",
    "favicon.png",
    "favicon.ico",
    "apple-touch-icon.png",
    "og.jpg",
  ];
  for (const file of files) {
    await copyFile(path.join(root, "src", file), path.join(dist, file));
  }
}

async function main() {
  assertHighlight();
  await mkdir(dist, { recursive: true });
  await copyStatic();
  for (const font of fonts) await ensureFont(font);

  const scripts = await loadScripts();
  if (scripts.length === 0) throw new Error("no scripts found");

  const indexMain = `<div class="catalog">${scripts.map(entryHtml).join("\n")}</div>`;
  await writeFile(
    path.join(dist, "index.html"),
    shell({
      title: "Scripts · Erbil Nas",
      description: "Small useful scripts by Erbil Nas.",
      canonicalPath: "/",
      ogImage: "/og.jpg",
      bodyClass: "home",
      main: indexMain,
    }),
  );

  const urls = [`${origin}/`];
  for (const script of scripts) {
    const pageDir = path.join(dist, script.slug);
    await mkdir(pageDir, { recursive: true });
    await writeFile(path.join(pageDir, "index.html"), scriptPage(script));
    const rawDir = path.join(dist, "scripts", script.group);
    await mkdir(rawDir, { recursive: true });
    await writeFile(path.join(rawDir, `${script.base}.js`), script.source);
    const ogName = `${script.slug.replaceAll("/", "--")}.jpg`;
    const ogSrc = path.join(root, "src", "og", ogName);
    try {
      await access(ogSrc);
      await mkdir(path.join(dist, "og"), { recursive: true });
      await copyFile(ogSrc, path.join(dist, "og", ogName));
    } catch {
      // a script without its own image uses the site image
    }
    urls.push(`${origin}/${script.slug}/`);
  }

  await writeFile(
    path.join(dist, "404.html"),
    shell({
      title: "Not found · Scripts",
      description: "That path is not a script on this site.",
      canonicalPath: "/404.html",
      ogImage: "/og.jpg",
      bodyClass: "missing",
      main: `<h1>Nothing at this address.</h1><p class="lede">That path is not a script on this site.</p><p class="back"><a href="/">All scripts</a></p>`,
    }),
  );

  await writeFile(path.join(dist, "robots.txt"), "User-agent: *\nAllow: /\n");
  await writeFile(
    path.join(dist, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map((url) => `<url><loc>${url}</loc></url>`)
      .join("\n")}\n</urlset>\n`,
  );

  const raw = await readFile(path.join(dist, "scripts/youtube-music/like-all.js"));
  const original = await readFile(path.join(root, "scripts/youtube-music/like-all.js"));
  if (!raw.equals(original)) throw new Error("raw script bytes drifted");
  const page = await readFile(path.join(dist, "youtube-music/like-all/index.html"), "utf8");
  if (!page.includes("aria-pressed") || !page.includes("data-copy") || !page.includes("Raw file")) {
    throw new Error("script page is missing the listing");
  }
  const parsed = JSON.parse(page.match(/<script type="application\/json" id="source">([\s\S]*?)<\/script>/)[1]);
  if (parsed !== original.toString("utf8")) throw new Error("embedded copy source drifted");

  console.log(`built ${scripts.length} script${scripts.length === 1 ? "" : "s"} -> dist`);
}

await main();
