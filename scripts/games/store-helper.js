// ==UserScript==
// @name         Store price helper
// @namespace    https://scripts.erbilnas.com
// @version      1.0.0
// @description  Show the on-page price, an optional IsThereAnyDeal historical low, and a HowLongToBeat search.
// @match        https://store.steampowered.com/app/*
// @match        https://store.epicgames.com/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      api.isthereanydeal.com
// ==/UserScript==

(function () {
  if (window.top !== window) return;

  const style = document.createElement("style");
  style.textContent = [
    "#store-helper {",
    "  position: fixed;",
    "  z-index: 2147483646;",
    "  left: 16px;",
    "  bottom: 16px;",
    "  width: min(18.5rem, calc(100vw - 32px));",
    "  padding: 14px 16px 12px;",
    "  background: #1c1814;",
    "  color: #f3ecdf;",
    "  font: 15px/1.45 system-ui, 'Segoe UI', sans-serif;",
    "  border-top: 1px solid rgba(243, 236, 223, 0.4);",
    "}",
    "#store-helper p { margin: 0 0 0.55rem; }",
    "#store-helper .title { font-size: 1.05rem; }",
    "#store-helper a { color: #f3ecdf; }",
    "#store-helper button {",
    "  background: transparent;",
    "  color: #d9cfc0;",
    "  border: 0;",
    "  padding: 0;",
    "  font: inherit;",
    "  cursor: pointer;",
    "}",
    "#store-helper button:hover, #store-helper a:hover { color: #fff8ee; }",
    "#store-helper .actions { display: flex; flex-wrap: wrap; gap: 0.35rem 0.9rem; }",
    "#store-helper label { display: inline-flex; align-items: center; gap: 0.4rem; }",
    "#store-helper input {",
    "  width: 3.1rem;",
    "  background: #14110e;",
    "  color: #f3ecdf;",
    "  border: 1px solid rgba(243, 236, 223, 0.4);",
    "  font: inherit;",
    "  padding: 1px 4px;",
    "}",
  ].join("\n");
  document.documentElement.appendChild(style);

  const root = document.createElement("aside");
  root.id = "store-helper";
  const titleEl = document.createElement("p");
  titleEl.className = "title";
  const priceEl = document.createElement("p");
  const lowEl = document.createElement("p");
  const hltbEl = document.createElement("p");
  const actions = document.createElement("div");
  actions.className = "actions";
  const keyButton = document.createElement("button");
  keyButton.type = "button";
  const countryLabel = document.createElement("label");
  countryLabel.append(document.createTextNode("Country"));
  const countryInput = document.createElement("input");
  countryInput.maxLength = 2;
  countryInput.spellcheck = false;
  countryInput.autocomplete = "off";
  countryInput.value = String(GM_getValue("itadCountry", "") || "");
  countryLabel.append(countryInput);
  const hideButton = document.createElement("button");
  hideButton.type = "button";
  hideButton.textContent = "Hide";
  actions.append(keyButton, countryLabel, hideButton);
  root.append(titleEl, priceEl, lowEl, hltbEl, actions);
  document.documentElement.appendChild(root);

  let dismissed = false;
  let current = null;

  const clean = (value) => (value || "").replace(/\s+/g, " ").trim();

  function text(selector, scope) {
    const el = (scope || document).querySelector(selector);
    return clean(el ? el.textContent : "");
  }

  function readPage() {
    const host = location.hostname;
    if (host.endsWith("steampowered.com")) {
      const offer = document.querySelector(".game_area_purchase_game");
      const priceNode = offer && offer.querySelector(".discount_final_price, .game_purchase_price");
      const app = location.pathname.match(/\/app\/(\d+)/);
      return {
        title: text("#appHubAppName"),
        price: clean(priceNode ? priceNode.textContent : ""),
        appId: app ? app[1] : "",
      };
    }
    if (host.endsWith("epicgames.com") && /\/p\//.test(location.pathname)) {
      return {
        title: text('[data-testid="offer-title-info-title"]') || text("h1"),
        price: text('[data-testid="price-discounted"]') || text('[data-testid="price"]'),
        appId: "",
      };
    }
    return { title: "", price: "", appId: "" };
  }

  function countryCode() {
    const saved = String(GM_getValue("itadCountry", "") || "").trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(saved)) return saved;
    const wallet = window.g_rgWalletInfo && window.g_rgWalletInfo.wallet_country;
    if (typeof wallet === "string" && /^[A-Za-z]{2}$/.test(wallet)) return wallet.toUpperCase();
    return "";
  }

  function searchLink(title) {
    const link = document.createElement("a");
    link.href = "https://isthereanydeal.com/search/?q=" + encodeURIComponent(title);
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = "Search IsThereAnyDeal";
    return link;
  }

  function gmRequest(method, url, key, body) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method,
        url,
        data: body,
        headers: {
          Accept: "application/json",
          Authorization: "Bearer " + key,
          "Content-Type": "application/json",
        },
        onload: (response) => resolve(response),
        onerror: () => reject(new Error("request failed")),
        ontimeout: () => reject(new Error("request timed out")),
      });
    });
  }

  function fillLow(title, appId) {
    lowEl.replaceChildren();
    const key = String(GM_getValue("itadKey", "") || "").trim();
    if (!key) {
      lowEl.append(document.createTextNode("No IsThereAnyDeal key saved. "), searchLink(title));
      return;
    }
    lowEl.textContent = "Asking IsThereAnyDeal…";
    const params = new URLSearchParams();
    if (appId) params.set("appid", appId);
    else params.set("title", title);
    const country = countryCode();
    gmRequest("GET", "https://api.isthereanydeal.com/games/lookup/v1?" + params.toString(), key)
      .then((response) => {
        if (response.status === 401 || response.status === 403) throw new Error("rejected");
        if (response.status !== 200) throw new Error("status");
        const lookup = JSON.parse(response.responseText);
        if (!lookup.found || !lookup.game || !lookup.game.id) {
          lowEl.replaceChildren(document.createTextNode("No IsThereAnyDeal match. "), searchLink(title));
          return null;
        }
        const overview = new URLSearchParams();
        if (country) overview.set("country", country);
        const query = overview.toString();
        const url = "https://api.isthereanydeal.com/games/overview/v2" + (query ? "?" + query : "");
        return gmRequest("POST", url, key, JSON.stringify([lookup.game.id])).then((next) => ({ next, country }));
      })
      .then((result) => {
        if (!result) return;
        if (result.next.status !== 200) throw new Error("status");
        const body = JSON.parse(result.next.responseText);
        const row = body.prices && body.prices[0];
        const low = row && row.lowest;
        lowEl.replaceChildren();
        if (!low || !low.price) {
          lowEl.append(document.createTextNode("No historical low published. "));
        } else {
          const shop = low.shop && low.shop.name ? low.shop.name : "a shop";
          const where = result.country ? "" : " (ITAD default country)";
          lowEl.append(
            document.createTextNode(
              "Historical low: " + low.price.amount + " " + low.price.currency + " at " + shop + where + ". ",
            ),
          );
        }
        if (row && row.urls && row.urls.game) {
          const link = document.createElement("a");
          link.href = row.urls.game;
          link.target = "_blank";
          link.rel = "noreferrer";
          link.textContent = "Open on IsThereAnyDeal";
          lowEl.append(link);
        } else {
          lowEl.append(searchLink(title));
        }
      })
      .catch((error) => {
        lowEl.replaceChildren();
        const reason = error && error.message === "rejected" ? "The key was rejected. " : "IsThereAnyDeal did not answer. ";
        lowEl.append(document.createTextNode(reason), searchLink(title));
      });
  }

  function render(info) {
    if (dismissed) return;
    if (!info.title) {
      root.hidden = true;
      current = null;
      return;
    }
    root.hidden = false;
    const key = location.pathname + "\n" + info.title + "\n" + info.price + "\n" + countryCode();
    titleEl.textContent = info.title;
    priceEl.textContent = info.price ? "On this page: " + info.price : "On this page: price not shown";
    hltbEl.replaceChildren();
    const hltb = document.createElement("a");
    hltb.href = "https://howlongtobeat.com/?q=" + encodeURIComponent(info.title);
    hltb.target = "_blank";
    hltb.rel = "noreferrer";
    hltb.textContent = "Search HowLongToBeat";
    hltbEl.append(hltb);
    keyButton.textContent = String(GM_getValue("itadKey", "") || "").trim() ? "Replace key" : "Save key";
    if (current === key) return;
    current = key;
    fillLow(info.title, info.appId);
  }

  keyButton.addEventListener("click", () => {
    const entered = prompt("IsThereAnyDeal API key. Leave it empty to remove the saved key. It stays in this userscript manager.");
    if (entered === null) return;
    GM_setValue("itadKey", entered.trim());
    current = null;
    render(readPage());
  });

  countryInput.addEventListener("change", () => {
    GM_setValue("itadCountry", countryInput.value.trim().toUpperCase());
    current = null;
    render(readPage());
  });

  hideButton.addEventListener("click", () => {
    dismissed = true;
    root.hidden = true;
  });

  const started = Date.now();
  const timer = setInterval(() => {
    render(readPage());
    if (Date.now() - started > 20000) clearInterval(timer);
  }, 700);
  render(readPage());
})();
