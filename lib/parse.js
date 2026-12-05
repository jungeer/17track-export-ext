/** 从 17TRACK 结果页 DOM 解析订单列表 */
(function (global) {
  const STATUS_HINTS = [
    "Not found",
    "Info received",
    "In transit",
    "Pick up",
    "Out for Delivery",
    "Undelivered",
    "Delivered",
    "Alert",
    "Expired",
  ];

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

  function detectStatus(blockText) {
    // 优先匹配更长的短语
    const ordered = [
      "Out for Delivery",
      "Info received",
      "In transit",
      "Not found",
      "Pick up",
      "Undelivered",
      "Delivered",
      "Alert",
      "Expired",
    ];
    for (const s of ordered) {
      if (blockText.includes(s)) return s;
    }
    return "Unknown";
  }

  function findCardFromCopyButton(btn) {
    let best = null;
    let el = btn.parentElement;
    for (let i = 0; i < 15 && el; i++) {
      const t = (el.innerText || "").trim();
      const nos = [...t.matchAll(/\b\d{10,22}\b/g)].map((m) => m[0]);
      const uniq = [...new Set(nos)];
      const hasStatus = STATUS_HINTS.some((s) => t.includes(s));
      if (uniq.length === 1 && hasStatus && t.length < 4000) {
        best = el;
      }
      if (uniq.length > 1 && best) break;
      el = el.parentElement;
    }
    return best;
  }

  function collectCards(doc) {
    const root = doc || document;
    const btns = [
      ...root.querySelectorAll('button[title="Click to copy this number"]'),
    ];
    const cards = [];
    const seen = new Set();
    for (const btn of btns) {
      const card = findCardFromCopyButton(btn);
      if (!card || seen.has(card)) continue;
      seen.add(card);
      cards.push(card);
    }
    // 回退：bg-card 卡片
    if (!cards.length) {
      root.querySelectorAll('[class*="bg-card"]').forEach((el) => {
        const t = el.innerText || "";
        if (/\b\d{10,22}\b/.test(t) && STATUS_HINTS.some((s) => t.includes(s))) {
          cards.push(el);
        }
      });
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

    const status = detectStatus(text);
    const noMatch = text.match(/\b(\d{10,22})\b/);
    const trackingNo = noMatch ? noMatch[1] : "";
    if (!trackingNo) return null;

    const daysMatch = text.match(/\((\d+)\s*Days?\)/i);
    const daysLabel = daysMatch ? `${daysMatch[1]} Days` : "";

    let latestTime = "";
    let latestText = "";
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/Sync Time/i.test(line)) continue;
      const tm = line.match(/\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}(?::\d{2})?)?/);
      if (tm) {
        latestTime = tm[0];
        // 同一行剩余，或下一行
        const rest = line.replace(tm[0], "").replace(/^[,，\s]+/, "").trim();
        latestText = rest || lines[i + 1] || "";
        if (/^(Info received|Alert|In transit|Package Exception|Tracking Information|FAQ)/i.test(latestText)) {
          latestText = rest;
        }
        break;
      }
    }

    // 结构常见：号 / 状态 / origin / carrier / dest / time / event
    let origin = "";
    let dest = "";
    let carrier = "";
    const statusLineIdx = lines.findIndex((l) => STATUS_HINTS.some((s) => l.includes(s)));
    if (statusLineIdx >= 0) {
      origin = lines[statusLineIdx + 1] || "";
      carrier = lines[statusLineIdx + 2] || "";
      dest = lines[statusLineIdx + 3] || "";
      if (/Unknown/i.test(dest)) dest = "Unknown";
    }
    const carriers = [
      "Metropolitan",
      "USPS",
      "UPS",
      "FedEx",
      "DHL",
      "YunExpress",
      "China Post",
      "Yanwen",
    ];
    if (!carriers.some((c) => carrier.includes(c))) {
      for (const c of carriers) {
        if (text.includes(c)) {
          carrier = c;
          break;
        }
      }
    }

    const isAlert =
      status === "Alert" ||
      status === "Undelivered" ||
      status === "Expired" ||
      status === "Not found" ||
      /package exception/i.test(text) ||
      /order canceled|order cancelled|cancelled|canceled/i.test(text);

    return {
      trackingNo,
      status,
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
        const copyBtns = document.querySelectorAll(
          'button[title="Click to copy this number"]'
        ).length;
        const parsedOk = items.filter((i) => i.status !== "Unknown" || i.latestTime);

        if (expectedNos.length) {
          const hit = expectedNos.filter((n) =>
            items.some(
              (i) =>
                String(i.trackingNo).toUpperCase() === n.toUpperCase() &&
                (i.status !== "Unknown" || i.latestTime)
            )
          );
          // 多数已出结果，或 copy 按钮数达到期望
          if (
            hit.length >= Math.min(expectedNos.length, Math.max(1, expectedNos.length - 0)) &&
            (copyBtns >= expectedNos.length || hit.length === expectedNos.length)
          ) {
            resolve(items);
            return;
          }
          if (copyBtns >= expectedNos.length && parsedOk.length >= expectedNos.length) {
            resolve(items);
            return;
          }
        } else if (parsedOk.length >= minCount && copyBtns >= minCount) {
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
