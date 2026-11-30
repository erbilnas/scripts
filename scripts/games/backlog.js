// Export the games list open on howlongtobeat.com.
// Paste into the DevTools console. It only reads what the page has rendered.
// Set window.__stopExport = true to stop early and still save what was collected.
(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  window.__stopExport = false;
  const games = new Map();

  const clean = (value) => (value || "").replace(/\s+/g, " ").trim();

  const hoursOf = (value) => {
    const text = clean(value);
    if (!text || text === "--" || text === "—" || /^n\/a$/i.test(text)) return "";
    const clock = text.match(/(\d+)\s*h(?:\s*(\d+)\s*m)?/i);
    if (clock) {
      const hours = Number(clock[1]) + (clock[2] ? Number(clock[2]) / 60 : 0);
      return String(Math.round(hours * 10) / 10);
    }
    const minutes = text.match(/^(\d+)\s*m$/i);
    if (minutes) return String(Math.round((Number(minutes[1]) / 60) * 10) / 10);
    const number = text.match(/(\d+(?:\.\d+)?)/);
    return number ? number[1] : "";
  };

  const columnKind = (header) => {
    const name = header.toLowerCase();
    if (/complet/.test(name)) return "completionist";
    if (/extra/.test(name)) return "extra";
    if (/main/.test(name)) return "main";
    if (/platform|system|device/.test(name)) return "platform";
    if (/status|state|progress|list/.test(name)) return "status";
    if (/title|game|name/.test(name)) return "title";
    return "";
  };

  const blank = () => ({
    title: "",
    platform: "",
    status: "",
    main: "",
    extra: "",
    completionist: "",
    url: "",
  });

  const add = (row) => {
    if (!row || !row.title) return;
    const key = row.url || row.title;
    if (!games.has(key)) games.set(key, row);
  };

  const readTable = (table) => {
    const headerCells = [...table.querySelectorAll("thead th")];
    const firstRow = table.querySelector("tr");
    const headers = (headerCells.length ? headerCells : [...(firstRow ? firstRow.children : [])]).map((cell) =>
      clean(cell.textContent),
    );
    const kinds = headers.map(columnKind);
    if (!kinds.includes("title")) return [];
    const bodyRows = [...table.querySelectorAll("tbody tr")];
    const source = bodyRows.length ? bodyRows : [...table.querySelectorAll("tr")].slice(headerCells.length ? 0 : 1);
    return source.map((row) => {
      const cells = [...row.children].map((cell) => clean(cell.textContent));
      const item = blank();
      const link = row.querySelector('a[href*="/game/"]');
      if (link) {
        try {
          item.url = new URL(link.getAttribute("href") || "", location.origin).href;
        } catch {
          item.url = "";
        }
      }
      kinds.forEach((kind, index) => {
        const value = cells[index] || "";
        if (kind === "title") item.title = value;
        else if (kind === "platform") item.platform = value;
        else if (kind === "status") item.status = value;
        else if (kind === "main") item.main = hoursOf(value);
        else if (kind === "extra") item.extra = hoursOf(value);
        else if (kind === "completionist") item.completionist = hoursOf(value);
      });
      if (!item.title && link) item.title = clean(link.textContent);
      return item;
    });
  };

  const statusWord = /^(playing|backlog|replay|completed|retired|on hold|custom|shelved)$/i;

  const fromLines = (title, url, lines) => {
    const item = blank();
    item.title = title;
    item.url = url;
    const hours = [];
    for (const line of lines) {
      if (line === title) continue;
      if (statusWord.test(line)) {
        item.status = line;
        continue;
      }
      const hour = hoursOf(line);
      if (hour && /(\d+\s*h|\d+\s*m|\d)/.test(line) && line.length < 24) {
        hours.push(hour);
        continue;
      }
      if (!item.platform && line.length < 40) item.platform = line;
    }
    item.main = hours[0] || "";
    item.extra = hours[1] || "";
    item.completionist = hours[2] || "";
    return item;
  };

  const readLink = (link) => {
    const title = clean(link.textContent);
    if (!title || title.length > 180) return null;
    let url = "";
    try {
      url = new URL(link.getAttribute("href") || "", location.origin).href;
    } catch {
      return null;
    }
    let node = link;
    for (let depth = 0; depth < 5 && node.parentElement; depth += 1) {
      node = node.parentElement;
      const lines = node.innerText.split(/\n+/).map((line) => line.trim()).filter(Boolean);
      if (lines.length >= 2 && lines.length <= 12) return fromLines(title, url, lines);
    }
    return fromLines(title, url, [title]);
  };

  const harvest = () => {
    const tables = [...document.querySelectorAll("table")];
    const fromTables = tables.flatMap(readTable).filter((row) => row.title);
    if (fromTables.length) {
      fromTables.forEach(add);
      return;
    }
    for (const link of document.querySelectorAll('a[href*="/game/"]')) add(readLink(link));
  };

  const csvCell = (value) => {
    const text = String(value ?? "");
    const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const download = (name, text, type) => {
    const blob = new Blob([text], { type });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1500);
  };

  console.log("Reading the games on this page. Set window.__stopExport = true to stop early.");
  let idle = 0;
  while (idle < 5 && !window.__stopExport) {
    const before = games.size;
    harvest();
    const more = [...document.querySelectorAll("button, a")].find((el) => /^(load|show) more$/i.test(clean(el.textContent)));
    if (more) more.click();
    if (games.size === before && !more) {
      idle += 1;
      console.log(`No new games (${idle}/5). ${games.size} saved.`);
    } else {
      idle = 0;
      console.log(`${games.size} games`);
    }
    window.scrollBy(0, Math.max(480, Math.floor(window.innerHeight * 0.7)));
    await sleep(900);
  }
  harvest();

  const rows = [...games.values()];
  if (rows.length === 0) {
    console.warn("No games found. Open your games list on howlongtobeat.com and run this again.");
    return;
  }

  const sum = (name) => rows.reduce((total, row) => total + (row[name] === "" ? 0 : Number(row[name])), 0);
  const has = (name) => rows.some((row) => row[name] !== "");
  let basis = "no hour column was shown";
  let total = 0;
  if (has("main")) {
    basis = "main story";
    total = sum("main");
  } else if (has("extra")) {
    basis = "main + extra";
    total = sum("extra");
  } else if (has("completionist")) {
    basis = "completionist";
    total = sum("completionist");
  }
  const shown = Math.round(total * 10) / 10;
  console.log(basis === "no hour column was shown" ? "No hour column was shown." : `Total ${shown} hours (${basis}).`);

  const header = ["title", "platform", "status", "main_hours", "extra_hours", "completionist_hours", "url"];
  const csv = [
    header,
    ...rows.map((row) => [row.title, row.platform, row.status, row.main, row.extra, row.completionist, row.url]),
  ]
    .map((cols) => cols.map(csvCell).join(","))
    .join("\n");
  download("hltb-games.csv", `\uFEFF${csv}\n`, "text/csv");
  download("hltb-games.json", `${JSON.stringify(rows, null, 2)}\n`, "application/json");
  console.log(`Saved ${rows.length} games as CSV and JSON.`);
})();
