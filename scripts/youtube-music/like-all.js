(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const t0 = Date.now();
  const fmt = s => `${Math.floor(s / 60)}m ${Math.floor(s % 60)}s`;
  const total = parseInt((document.querySelector('ytmusic-responsive-header-renderer .second-subtitle, .second-subtitle')?.textContent || '').replace(/[^\d]/g, '')) || null;
  const done = new WeakSet();
  let liked = 0, skipped = 0, failed = 0, noBtn = 0, idle = 0, batch = 0;
  const info = row => {
    const cols = row.querySelectorAll('yt-formatted-string');
    return `${cols[0]?.textContent?.trim() || '?'} — ${cols[1]?.textContent?.trim() || '?'}`;
  };
  console.log(`%c▶ Start${total ? ` (playlist says ~${total} songs)` : ''}`, 'color:#0af;font-weight:bold');
  while (idle < 5) {
    const rows = [...document.querySelectorAll('ytmusic-responsive-list-item-renderer')];
    const fresh = rows.filter(r => !done.has(r));
    if (!fresh.length) {
      idle++;
      console.log(`%c… no new songs loaded (try ${idle}/5), scrolling again`, 'color:#999');
    } else {
      idle = 0; batch++;
      console.log(`%c— Batch ${batch}: ${fresh.length} new songs (${rows.length} loaded)`, 'color:#fa0;font-weight:bold');
      for (const row of fresh) {
        done.add(row);
        const n = liked + skipped + failed + noBtn + 1;
        const btn = row.querySelector('ytmusic-like-button-renderer #button-shape-like button');
        if (!btn) { noBtn++; console.warn(`#${n} ⚠ no like button: ${info(row)}`); continue; }
        if (btn.getAttribute('aria-pressed') === 'true') { skipped++; console.log(`#${n} ↷ already liked: ${info(row)}`); continue; }
        btn.click();
        await sleep(300 + Math.random() * 300);
        if (btn.getAttribute('aria-pressed') === 'true') {
          liked++; console.log(`#${n} ♥ liked: ${info(row)}`);
        } else {
          failed++; console.warn(`#${n} ✖ like did not stick: ${info(row)}`);
          if (failed % 10 === 0) console.error(`${failed} failed likes so far, YouTube may be throttling. Consider stopping and retrying later.`);
        }
      }
      const processed = liked + skipped + failed + noBtn;
      const secs = (Date.now() - t0) / 1000;
      const rate = processed / secs;
      const pct = total ? ` | ${((processed / total) * 100).toFixed(1)}%` : '';
      const eta = total && rate ? ` | ETA ${fmt((total - processed) / rate)}` : '';
      console.log(`%c📊 ${processed} processed${pct} | ♥ ${liked} liked | ↷ ${skipped} skipped | ✖ ${failed} failed | ⚠ ${noBtn} no button | ${rate.toFixed(1)}/s | elapsed ${fmt(secs)}${eta}`, 'color:#0c6;font-weight:bold');
    }
    rows.at(-1)?.scrollIntoView({ block: 'end' });
    window.scrollBy(0, 2000);
    await sleep(2500);
  }
  console.log(`%c✔ Done in ${fmt((Date.now() - t0) / 1000)}: ♥ ${liked} liked, ↷ ${skipped} already liked, ✖ ${failed} failed, ⚠ ${noBtn} no button`, 'color:#0af;font-weight:bold;font-size:14px');
})();
