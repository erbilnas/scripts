import { mkdir, readFile, readdir, writeFile, copyFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, "dist");
const origin = "https://scripts.erbilnas.com";
const SHELVES = ["YouTube Music", "Games", "TeslaMate", "X", "GitHub"];
const SOURCE_EXT = new Set([".js", ".py", ".sh"]);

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

const PY_KEYWORDS = new Set(
  "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield".split(
    " ",
  ),
);

const SH_KEYWORDS = new Set(
  "if then else elif fi for while do done case esac in function select until return exit local readonly declare typeset export unset shift source".split(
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

function highlightPlain(src, keywords, kind) {
  const lines = [[]];
  const push = (type, text) => {
    const line = lines[lines.length - 1];
    const last = line[line.length - 1];
    if (last && last.type === type) last.text += text;
    else line.push({ type, text });
  };

  let i = 0;
  let mode = "code";
  let quote = "";
  let triple = false;
  let raw = false;

  const boundary = (index) => index <= 0 || !/[A-Za-z0-9_]/.test(src[index - 1]);

  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    const third = src[i + 2];

    if (ch === "\n") {
      if (mode === "comment") mode = "code";
      lines.push([]);
      i += 1;
      continue;
    }

    if (mode === "comment") {
      push("c", ch);
      i += 1;
      continue;
    }

    if (mode === "string") {
      const canEscape = !raw && (kind === "py" || quote === '"');
      if (canEscape && ch === "\\" && next !== undefined && next !== "\n") {
        push("s", ch + next);
        i += 2;
        continue;
      }
      if (triple && ch === quote && next === quote && third === quote) {
        push("s", quote + quote + quote);
        i += 3;
        mode = "code";
        continue;
      }
      push("s", ch);
      i += 1;
      if (!triple && ch === quote) mode = "code";
      continue;
    }

    const comment = ch === "#" && (kind === "py" || i === 0 || /[\s;&|(]/.test(src[i - 1]));
    if (comment) {
      mode = "comment";
      push("c", ch);
      i += 1;
      continue;
    }

    if (kind === "py" && /[rRuUbBfF]/.test(ch) && boundary(i)) {
      let j = i;
      while (j < src.length && /[rRuUbBfF]/.test(src[j])) j += 1;
      if (j > i && (src[j] === "'" || src[j] === '"')) {
        raw = /r/i.test(src.slice(i, j));
        push("s", src.slice(i, j));
        i = j;
        quote = src[i];
        triple = src[i + 1] === quote && src[i + 2] === quote;
        push("s", triple ? quote + quote + quote : quote);
        i += triple ? 3 : 1;
        mode = "string";
        continue;
      }
    }

    if (ch === "'" || ch === '"') {
      raw = false;
      quote = ch;
      triple = next === ch && third === ch;
      push("s", triple ? ch + next + third : ch);
      i += triple ? 3 : 1;
      mode = "string";
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j += 1;
      const word = src.slice(i, j);
      push(keywords.has(word) ? "k" : "p", word);
      i = j;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[0-9_]/.test(src[j])) j += 1;
      if (src[j] === "." && /[0-9]/.test(src[j + 1] || "")) {
        j += 1;
        while (j < src.length && /[0-9_]/.test(src[j])) j += 1;
      }
      push("n", src.slice(i, j));
      i = j;
      continue;
    }

    push("p", ch);
    i += 1;
  }

  if (lines.length > 0 && lines[lines.length - 1].length === 0) lines.pop();
  return lines;
}

function highlightSource(src, ext) {
  if (ext === ".py") return highlightPlain(src, PY_KEYWORDS, "py");
  if (ext === ".sh") return highlightPlain(src, SH_KEYWORDS, "sh");
  return highlight(src);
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
  const py = highlightPlain('x = "a#b"\n', PY_KEYWORDS, "py");
  if (reconstruct(py) !== 'x = "a#b"') throw new Error("python highlighter dropped characters");
  if (!py.flat().some((token) => token.type === "s" && token.text.includes("#"))) {
    throw new Error("python string swallowed a hash");
  }
  const sh = highlightPlain('echo "hi # still" # note\n', SH_KEYWORDS, "sh");
  if (reconstruct(sh) !== 'echo "hi # still" # note') throw new Error("shell highlighter dropped characters");
  if (!sh.flat().some((token) => token.type === "c" && token.text.includes("note"))) {
    throw new Error("shell comment was not marked");
  }
}

function headline(lines) {
  return lines
    .map((line, index) => (index === 1 ? `<em>${esc(line)}</em>` : esc(line)))
    .join("<br>");
}

function arrow() {
  return `<svg class="arrow" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M5 14.5 L14.5 5 M8.2 5 H14.5 V11.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function shelfId(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function cssAttr(value) {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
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
      const ext = path.extname(file);
      if (!SOURCE_EXT.has(ext)) continue;
      const base = path.basename(file, ext);
      const metaPath = path.join(folder, `${base}.json`);
      const sourcePath = path.join(folder, file);
      let metaRaw;
      try {
        metaRaw = await readFile(metaPath, "utf8");
      } catch {
        throw new Error(`${sourcePath} has no ${base}.json`);
      }
      const meta = JSON.parse(metaRaw);
      requireFields(meta, metaPath, [
        "title",
        "headline",
        "summary",
        "description",
        "kind",
        "surface",
        "shelf",
        "added",
        "usageLead",
        "usage",
        "caveatLead",
        "caveats",
      ]);
      if (!Array.isArray(meta.headline) || meta.headline.length < 1 || meta.headline.length > 2) {
        throw new Error(`${metaPath} headline must be one or two lines`);
      }
      if (typeof meta.shelf !== "string" || meta.shelf.trim() === "") {
        throw new Error(`${metaPath} shelf must be a name`);
      }
      if (meta.order !== undefined && !Number.isInteger(meta.order)) {
        throw new Error(`${metaPath} order must be an integer`);
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.added)) throw new Error(`${metaPath} added must be YYYY-MM-DD`);
      const source = await readFile(sourcePath);
      const slug = `${group.name}/${base}`;
      scripts.push({
        slug,
        group: group.name,
        base,
        ext,
        order: meta.order ?? 0,
        meta,
        source,
        text: source.toString("utf8"),
      });
    }
  }
  return scripts;
}

function entryHtml(script, index) {
  const number = String(index + 1).padStart(2, "0");
  const lines = script.text.replace(/\n$/, "").split("\n").length;
  return `<a class="entry" href="/${script.slug}/">
<span class="entry-meta">
<span class="num">${number}</span>
<span class="kind">${esc(script.meta.kind)}</span>
<span class="lines">${lines} lines</span>
${arrow()}
</span>
<h3>${headline(script.meta.headline)}</h3>
<p class="lede">${esc(script.meta.summary)}</p>
</a>`;
}

function catalogHtml(scripts) {
  const buckets = new Map(SHELVES.map((name) => [name, []]));
  const extras = [];
  for (const script of scripts) {
    if (!buckets.has(script.meta.shelf) && !extras.includes(script.meta.shelf)) extras.push(script.meta.shelf);
  }
  for (const name of extras.sort()) buckets.set(name, []);
  const ranked = [...scripts].sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
  for (const script of ranked) buckets.get(script.meta.shelf).push(script);
  let index = 0;
  const sections = [];
  const filterRules = [];
  const filters = [
    `<span class="filter-item">
<input class="filter-input" type="radio" name="shelf-filter" id="filter-all" checked>
<label class="filter" for="filter-all">All <span class="count">${ranked.length}</span></label>
</span>`,
  ];
  for (const [name, items] of buckets) {
    if (items.length === 0) continue;
    const id = shelfId(name);
    const entries = items.map((script) => entryHtml(script, index++)).join("\n");
    filterRules.push(
      `.home-catalog:has(#filter-${id}:checked) .shelf:not([data-shelf="${cssAttr(name)}"]){display:none}`,
    );
    filters.push(
      `<span class="filter-item">
<input class="filter-input" type="radio" name="shelf-filter" id="filter-${id}">
<label class="filter" for="filter-${id}">${esc(name)} <span class="count">${items.length}</span></label>
</span>`,
    );
    sections.push(
      `<section class="shelf" data-shelf="${esc(name)}" id="${id}"><h2 class="shelf-name">${esc(name)} <span class="shelf-count">${items.length}</span></h2><div class="shelf-list">${entries}</div></section>`,
    );
  }
  return `<style>${filterRules.join("")}</style>
<p class="intro">Small browser, userscript, and CLI utilities. Read, copy, or run.</p>
<div class="home-catalog">
<fieldset class="filters">
<legend class="sr-only">Categories</legend>
${filters.join("\n")}
</fieldset>
<div class="catalog">${sections.join("\n")}</div>
</div>`;
}

function scriptPage(script) {
  const lines = highlightSource(script.text, script.ext);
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
  const filename = `${script.base}${script.ext}`;
  const rawHref = `/scripts/${script.slug}${script.ext}`;
  const main = `<p class="back"><a href="/">&#8592; All scripts</a></p>
<h1>${headline(script.meta.headline)}</h1>
<p class="lede">${esc(script.meta.description)}</p>
<ul class="meta-strip">
<li>${esc(script.meta.shelf)}</li>
<li>${esc(script.meta.kind)}</li>
<li>${esc(script.meta.surface)}</li>
<li>${lineCount} lines</li>
</ul>
<h2 class="section">${esc(script.meta.usageLead)}</h2>
<ol class="steps">${steps}</ol>
<h2 class="section">${esc(script.meta.caveatLead)}</h2>
<div class="caveats">${caveats}</div>
<div class="listing" translate="no">
<div class="listing-bar">
<span class="file">${esc(filename)}</span>
<a href="${rawHref}">Raw file</a>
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

  const indexMain = catalogHtml(scripts);
  await writeFile(
    path.join(dist, "index.html"),
    shell({
      title: "Scripts · Erbil Nas",
      description: "Small browser, userscript, and CLI utilities. Read, copy, or run.",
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
    await writeFile(path.join(rawDir, `${script.base}${script.ext}`), script.source);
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
      main: `<p class="back"><a href="/">&#8592; All scripts</a></p><h1>Nothing at this address.</h1><p class="lede">That path is not a script on this site.</p>`,
    }),
  );

  await writeFile(path.join(dist, "robots.txt"), "User-agent: *\nAllow: /\n");
  await writeFile(
    path.join(dist, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map((url) => `<url><loc>${url}</loc></url>`)
      .join("\n")}\n</urlset>\n`,
  );

  const indexHtml = await readFile(path.join(dist, "index.html"), "utf8");
  const entryCount = indexHtml.match(/class="entry"/g)?.length ?? 0;
  if (entryCount !== scripts.length) throw new Error(`index listed ${entryCount} of ${scripts.length} scripts`);
  if (!indexHtml.includes('class="intro"') || !indexHtml.includes('id="filter-all"')) {
    throw new Error("index is missing the intro or category filters");
  }
  for (const name of SHELVES) {
    if (!indexHtml.includes(`class="shelf-name">${name} `)) throw new Error(`index missing shelf ${name}`);
    if (!indexHtml.includes(`data-shelf="${name}"`)) throw new Error(`index missing shelf marker ${name}`);
    if (!indexHtml.includes(`#filter-${shelfId(name)}:checked`)) {
      throw new Error(`index missing filter rule for ${name}`);
    }
  }

  for (const script of scripts) {
    const filename = `${script.base}${script.ext}`;
    const raw = await readFile(path.join(dist, "scripts", script.group, filename));
    if (!raw.equals(script.source)) throw new Error(`raw bytes drifted for ${script.slug}`);
    const page = await readFile(path.join(dist, script.slug, "index.html"), "utf8");
    const rawHref = `/scripts/${script.slug}${script.ext}`;
    if (!page.includes("data-copy") || !page.includes(`href="${rawHref}"`) || !page.includes(filename)) {
      throw new Error(`script page is missing the listing for ${script.slug}`);
    }
    const parsed = JSON.parse(page.match(/<script type="application\/json" id="source">([\s\S]*?)<\/script>/)[1]);
    if (parsed !== script.text) throw new Error(`embedded copy source drifted for ${script.slug}`);
  }

  console.log(`built ${scripts.length} script${scripts.length === 1 ? "" : "s"} -> dist`);
}

await main();
