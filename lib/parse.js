/** 从 17TRACK 结果页 DOM 解析订单列表。定位不依赖界面文案。 */
(function (global) {
  const STATUS_BY_CODE = {
    0: "Not found",
    "00": "Not found",
    "05": "Info received",
    10: "In transit",
    20: "Expired",
    30: "Pick up",
    32: "Out for Delivery",
    35: "Undelivered",
    40: "Delivered",
    50: "Alert",
  };
  const ALERT_CODES = new Set(["0", "00", "20", "35", "50"]);

  function statusLinks(root) {
    return [...root.querySelectorAll('a[href*="228084227"]')];
  }

  function statusLabelEl(link) {
    if (!link || !link.parentElement) return null;
    const box = link.parentElement.querySelector(".flex-1");
    if (!box) return null;
    return box.querySelector(".text-text-primary") || box.lastElementChild;
  }

  function routeColumn(link) {
    if (!link) return null;
    const row = link.closest('[class*="gap-4"]');
    if (!row) return null;
    return [...row.children].find((el) => String(el.className).includes("min-w-[240px]")) || null;
  }

  function statusCodeFromLink(link) {
    if (!link) return "";
    const hash = (link.hash || "").replace("#", "");
    if (hash) return hash;
    const m = (link.getAttribute("href") || "").match(/#(\d+)/);
    return m ? m[1] : "";
  }

  function cleanText(s) {
    return String(s || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function parseLatestTime(text) {
    const m = String(text || "").match(
      /(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}(?::\d{2})?))?/
    );
    if (!m) return null;
    const iso = m[2] ? `${m[1]}T${m[2]}` : `${m[1]}T00:00:00`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  function trackingNumbersIn(text) {
    return [...new Set((text.match(/\b\d{10,22}\b/g) || []))];
  }

  function findCardFromStatusLink(link) {
    let best = null;
    let el = link.parentElement;
    for (let i = 0; i < 15 && el; i++) {
      const uniq = trackingNumbersIn(el.innerText || "");
      if (uniq.length === 1 && (el.innerText || "").length < 4000) best = el;
      if (uniq.length > 1 && best) break;
      el = el.parentElement;
    }
    return best;
  }

  function collectCards(doc) {
    const root = doc || document;
    const cards = [];
    const seen = new Set();
    for (const link of statusLinks(root)) {
      const card = findCardFromStatusLink(link);
      if (!card || seen.has(card)) continue;
      seen.add(card);
      cards.push(card);
    }
    return cards;
  }

  function parseCard(el) {
    const lines = (el.innerText || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const text = lines.join("\n");
    if (!text) return null;

    const statusLink = el.querySelector('a[href*="228084227"]');
    const statusCode = statusCodeFromLink(statusLink);
    const statusEl = statusLabelEl(statusLink);
    const statusText = cleanText(
      (statusEl && statusEl.textContent) || (statusLink && statusLink.getAttribute("title"))
    );
    const status = STATUS_BY_CODE[statusCode] || statusText || "Unknown";
    const trackingNo = trackingNumbersIn(text)[0] || "";
    if (!trackingNo) return null;

    const daysSource = statusText || text;
    const daysMatch = daysSource.match(/\((\d+)[^)]*\)/);
    const daysLabel = daysMatch ? daysMatch[1] : "";

    let latestTime = "";
    let latestText = "";
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/GMT|UTC/i.test(line)) continue;
      const tm = line.match(/\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}(?::\d{2})?)?/);
      if (!tm) continue;
      latestTime = tm[0];
      const rest = line.replace(tm[0], "").replace(/^[,，\s]+/, "").trim();
      const next = lines[i + 1] || "";
      latestText = rest || (/\d{4}-\d{2}-\d{2}/.test(next) ? "" : next);
      break;
    }

    let origin = "";
    let dest = "";
    let carrier = "";
    const routeCol = routeColumn(statusLink);
    const routeLines = routeCol
      ? (routeCol.innerText || "")
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
      : [];
    if (routeLines.length >= 2) {
      origin = routeLines[0] || "";
      carrier = routeLines[1] || "";
      dest = routeLines[2] || "";
    } else {
      const statusLineIdx = lines.findIndex((l) => statusText && l.includes(statusText));
      if (statusLineIdx >= 0) {
        const following = [];
        for (let i = statusLineIdx + 1; i < lines.length && following.length < 3; i++) {
          if (/\d{4}-\d{2}-\d{2}/.test(lines[i])) break;
          following.push(lines[i]);
        }
        origin = following[0] || "";
        carrier = following[1] || "";
        dest = following[2] || "";
      }
    }

    const isAlert = ALERT_CODES.has(String(statusCode));

    return {
      trackingNo,
      status,
      statusCode: String(statusCode || ""),
      daysLabel,
      carrier: cleanText(carrier),
      origin: cleanText(origin),
      dest: cleanText(dest),
      latestTime,
      latestText: cleanText(latestText),
      isAlert,
      lastUpdateAt: parseLatestTime(latestTime),
      parseError: "",
      rawSnippet: text.slice(0, 240),
    };
  }

  function expectedNumsFromHash() {
    const hash = (location.hash || "").replace(/^#/, "");
    let numsParam = "";
    hash.split("&").forEach((part) => {
      const [k, v] = part.split("=");
      if (k === "nums") numsParam = decodeURIComponent(v || "");
    });
    if (!numsParam) return [];
    return numsParam
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function parsePage(doc) {
    const root = doc || document;
    const cards = collectCards(root);
    const byNo = new Map();

    for (const el of cards) {
      const item = parseCard(el);
      if (!item || !item.trackingNo) continue;
      const prev = byNo.get(item.trackingNo);
      if (
        !prev ||
        (item.latestText && item.latestText.length > (prev.latestText || "").length) ||
        (item.status !== "Unknown" && prev.status === "Unknown")
      ) {
        byNo.set(item.trackingNo, item);
      }
    }

    for (const no of expectedNumsFromHash()) {
      if (!byNo.has(no)) {
        byNo.set(no, {
          trackingNo: no,
          status: "Unknown",
          statusCode: "",
          daysLabel: "",
          carrier: "",
          origin: "",
          dest: "",
          latestTime: "",
          latestText: "",
          isAlert: false,
          lastUpdateAt: null,
          parseError: "页面未解析到该单",
          rawSnippet: "",
        });
      }
    }

    return Array.from(byNo.values());
  }

  function waitForResults(opts) {
    const timeoutMs = (opts && opts.timeoutMs) || 45000;
    const expectedNos = (opts && opts.expectedNos) || [];
    const minCount = (opts && opts.minCount) || Math.max(1, expectedNos.length || 1);
    const start = Date.now();

    return new Promise((resolve, reject) => {
      const tick = () => {
        const items = parsePage(document);
        const cardCount = statusLinks(document).length;
        const parsedOk = items.filter((i) => i.statusCode || i.latestTime);

        if (expectedNos.length) {
          const hit = expectedNos.filter((n) =>
            items.some(
              (i) =>
                String(i.trackingNo).toUpperCase() === n.toUpperCase() &&
                (i.statusCode || i.latestTime)
            )
          );
          // 多数已出结果，或 copy 按钮数达到期望
          if (
            hit.length >= Math.min(expectedNos.length, Math.max(1, expectedNos.length - 0)) &&
            (cardCount >= expectedNos.length || hit.length === expectedNos.length)
          ) {
            resolve(items);
            return;
          }
          if (cardCount >= expectedNos.length && parsedOk.length >= expectedNos.length) {
            resolve(items);
            return;
          }
        } else if (parsedOk.length >= minCount && cardCount >= minCount) {
          resolve(items);
          return;
        }

        if (Date.now() - start > timeoutMs) {
          if (items.length) resolve(items);
          else reject(new Error("等待结果超时"));
          return;
        }
        setTimeout(tick, 700);
      };
      tick();
    });
  }

  global.Track17Parse = {
    parsePage,
    parseCard,
    waitForResults,
    parseLatestTime,
    collectCards,
  };
})(typeof window !== "undefined" ? window : globalThis);
