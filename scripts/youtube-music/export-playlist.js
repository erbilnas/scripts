// Export the playlist open on music.youtube.com.
// Paste into the DevTools console. It only reads the page, then downloads CSV and JSON.
// Set window.__stopExport = true to stop early and still save what was collected.
(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  window.__stopExport = false;

  const header = document.querySelector("ytmusic-responsive-header-renderer .second-subtitle, .second-subtitle");
  const totalMatch = (header?.textContent || "").match(/(\d[\d,]*)\s+songs?/i);
  const total = totalMatch ? parseInt(totalMatch[1].replace(/,/g, ""), 10) : null;
  const songs = new Map();

  const clean = (value) => (value || "").replace(/\s+/g, " ").trim();

  const readRow = (row) => {
    const title = clean(row.querySelector("yt-formatted-string.title, .title")?.textContent);
    const columns = [...row.querySelectorAll(".secondary-flex-columns .flex-column")];
    const artists = clean(columns[0]?.textContent);
    const album = clean(columns[1]?.textContent);
    const duration = clean(row.querySelector(".fixed-column")?.textContent);
    const link = row.querySelector('a[href*="watch"]');
    let url = "";
    if (link) {
      try {
        url = new URL(link.getAttribute("href") || "", "https://music.youtube.com").href;
      } catch {
        url = "";
      }
    }
    if (!title && !url) return null;
    return { title, artists, album, duration, url };
  };

  const harvest = () => {
    for (const row of document.querySelectorAll("ytmusic-responsive-list-item-renderer")) {
      const song = readRow(row);
      if (!song) continue;
      const key = song.url || `${song.title}|${song.artists}|${song.duration}`;
      if (!songs.has(key)) songs.set(key, song);
    }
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

  console.log(total ? `Playlist says about ${total} songs. Scrolling.` : "Scrolling the playlist.");
  console.log("Set window.__stopExport = true to stop and save what is loaded.");

  let idle = 0;
  while (idle < 6 && !window.__stopExport) {
    const before = songs.size;
    harvest();
    if (songs.size === before) {
      idle += 1;
      console.log(`No new songs (${idle}/6). Scrolling again. ${songs.size} saved.`);
    } else {
      idle = 0;
      const pct = total ? ` (${Math.min(100, Math.round((songs.size / total) * 100))}%)` : "";
      console.log(`${songs.size} songs${pct}`);
    }
    if (total && songs.size >= total) break;
    const rows = [...document.querySelectorAll("ytmusic-responsive-list-item-renderer")];
    rows.at(-1)?.scrollIntoView({ block: "end" });
    window.scrollBy(0, Math.max(480, Math.floor(window.innerHeight * 0.55)));
    await sleep(1200);
  }

  harvest();
  if (songs.size === 0) {
    console.warn("No songs found. Open a playlist on music.youtube.com and run this again.");
    return;
  }

  const rows = [...songs.values()];
  const headerRow = ["title", "artists", "album", "duration", "url"];
  const csv = [headerRow, ...rows.map((row) => [row.title, row.artists, row.album, row.duration, row.url])]
    .map((cols) => cols.map(csvCell).join(","))
    .join("\n");
  download("youtube-music-playlist.csv", `\uFEFF${csv}\n`, "text/csv");
  download("youtube-music-playlist.json", `${JSON.stringify(rows, null, 2)}\n`, "application/json");
  console.log(`Saved ${rows.length} songs as CSV and JSON.`);
})();
