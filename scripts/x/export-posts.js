// Export the posts rendered on an x.com bookmarks or profile page.
// Paste into the DevTools console. It only reads what is already on the page.
// Set window.__stopExport = true to stop early and still save what was collected.
(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  window.__stopExport = false;
  const posts = new Map();

  const metric = (article, pattern) => {
    const labels = [...article.querySelectorAll("[aria-label]")].map((el) => el.getAttribute("aria-label") || "");
    for (const label of labels) {
      const match = label.match(pattern);
      if (match) return match[1].replace(/\s+/g, "");
    }
    return "";
  };

  const readPost = (article) => {
    const link = article.querySelector('a[href*="/status/"]');
    if (!link) return null;
    let url = "";
    try {
      url = new URL(link.getAttribute("href") || "", location.origin).href.split("?")[0];
    } catch {
      return null;
    }
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    const author = parts.length >= 3 && parts[1] === "status" ? parts[0] : "";
    const time = article.querySelector("time");
    const text = article.querySelector('[data-testid="tweetText"]');
    return {
      text: text ? text.innerText.trim() : "",
      author,
      date: time ? time.getAttribute("datetime") || time.textContent.trim() : "",
      url,
      replies: metric(article, /([\d.,]+\s*[KMB]?)\s+repl(?:y|ies)/i),
      reposts: metric(article, /([\d.,]+\s*[KMB]?)\s+reposts?/i),
      likes: metric(article, /([\d.,]+\s*[KMB]?)\s+likes?/i),
      bookmarks: metric(article, /([\d.,]+\s*[KMB]?)\s+bookmarks?/i),
      views: metric(article, /([\d.,]+\s*[KMB]?)\s+views?/i),
    };
  };

  const harvest = () => {
    for (const article of document.querySelectorAll('article[data-testid="tweet"]')) {
      const post = readPost(article);
      if (post && !posts.has(post.url)) posts.set(post.url, post);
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

  console.log("Reading posts already rendered on this page. Scrolling slowly.");
  console.log("Set window.__stopExport = true to stop and save what is loaded. Reload the tab if X asks you to slow down.");

  let idle = 0;
  while (idle < 6 && !window.__stopExport) {
    const before = posts.size;
    harvest();
    if (posts.size === before) {
      idle += 1;
      console.log(`No new posts (${idle}/6). ${posts.size} saved.`);
    } else {
      idle = 0;
      console.log(`${posts.size} posts`);
    }
    const articles = [...document.querySelectorAll('article[data-testid="tweet"]')];
    articles.at(-1)?.scrollIntoView({ block: "end" });
    window.scrollBy(0, Math.max(500, Math.floor(window.innerHeight * 0.6)));
    await sleep(1500);
  }
  harvest();

  const rows = [...posts.values()];
  if (rows.length === 0) {
    console.warn("No posts found. Open bookmarks or a profile on x.com and run this again.");
    return;
  }

  const header = ["text", "author", "date", "url", "replies", "reposts", "likes", "bookmarks", "views"];
  const csv = [
    header,
    ...rows.map((row) => [row.text, row.author, row.date, row.url, row.replies, row.reposts, row.likes, row.bookmarks, row.views]),
  ]
    .map((cols) => cols.map(csvCell).join(","))
    .join("\n");
  download("x-posts.csv", `\uFEFF${csv}\n`, "text/csv");
  download("x-posts.json", `${JSON.stringify(rows, null, 2)}\n`, "application/json");
  console.log(`Saved ${rows.length} posts as CSV and JSON.`);
})();
