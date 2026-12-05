/** Service worker：图标点击 + 分批查询编排 */

const TRACK_HOST = "t.17track.net";

let job = null;
// job: { tabId, batches, index, merged, waitingDecision, resolveWait }

function isTrackUrl(url) {
  try {
    const u = new URL(url);
    return u.hostname === TRACK_HOST || u.hostname.endsWith(".17track.net");
  } catch {
    return false;
  }
}

async function ensureTrackTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  let tab = tabs[0];
  if (tab && tab.url && isTrackUrl(tab.url)) {
    return tab;
  }
  const all = await chrome.tabs.query({ url: ["https://t.17track.net/*"] });
  if (all[0]) {
    await chrome.tabs.update(all[0].id, { active: true });
    await chrome.windows.update(all[0].windowId, { focused: true });
    return all[0];
  }
  tab = await chrome.tabs.create({ url: "https://t.17track.net/en" });
  await waitTabComplete(tab.id);
  return tab;
}

function waitTabComplete(tabId, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("页面加载超时"));
    }, timeoutMs);
    function listener(id, info) {
      if (id === tabId && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.get(tabId, (t) => {
      if (t && t.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    });
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (e) {
    // content script 可能未注入，尝试再注入
    await chrome.scripting.executeScript({
      target: { tabId },
      files: [
        "vendor/xlsx.mini.min.js",
        "lib/parse.js",
        "lib/classify.js",
        "lib/format.js",
        "lib/export.js",
        "content/drawer.js",
        "content/content.js",
      ],
    });
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ["content/drawer.css"],
    });
    return await chrome.tabs.sendMessage(tabId, message);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function progress(tabId, payload) {
  return sendToTab(tabId, { type: "PROGRESS", payload }).catch(() => {});
}

async function runBatches(tabId, batches) {
  const merged = new Map();
  job = { tabId, batches, index: 0, merged, waitingDecision: null };

  for (let i = 0; i < batches.length; i++) {
    job.index = i;
    const batch = batches[i];
    const percentBase = (i / batches.length) * 100;

    await progress(tabId, {
      busy: true,
      title: `第 ${i + 1}/${batches.length} 批：准备查询 ${batch.length} 个`,
      percent: percentBase,
      log: `开始第 ${i + 1} 批（${batch.length} 个）`,
      canRetry: false,
    });

    const urlResp = await sendToTab(tabId, { type: "BUILD_BATCH_URL", nums: batch });
    const url =
      (urlResp && urlResp.url) ||
      `https://t.17track.net/en#nums=${encodeURIComponent(batch.join(","))}`;

    await chrome.tabs.update(tabId, { url });
    // hash 变化可能不触发 complete；稍等再 parse
    await sleep(1200);

    let attempt = 0;
    let doneBatch = false;
    while (!doneBatch) {
      attempt += 1;
      await progress(tabId, {
        title: `第 ${i + 1}/${batches.length} 批：等待渲染…（尝试 ${attempt}）`,
        percent: percentBase + 10,
        log: `等待第 ${i + 1} 批列表渲染`,
        canRetry: false,
        busy: true,
      });

      const parseResp = await sendToTab(tabId, {
        type: "WAIT_AND_PARSE",
        expectedNos: batch,
        timeoutMs: 45000,
        title: `第 ${i + 1}/${batches.length} 批：解析中…`,
        percent: percentBase + 40,
      });

      if (parseResp && parseResp.ok) {
        const items = parseResp.items || [];
        for (const it of items) merged.set(it.trackingNo, it);
        await sendToTab(tabId, {
          type: "BATCH_ITEMS",
          items: Array.from(merged.values()),
        });
        await progress(tabId, {
          title: `第 ${i + 1}/${batches.length} 批完成`,
          percent: ((i + 1) / batches.length) * 100,
          log: `第 ${i + 1} 批完成，解析 ${items.length} 条，累计 ${merged.size}`,
          level: "ok",
          canRetry: false,
        });
        doneBatch = true;
      } else {
        const err = (parseResp && parseResp.error) || "本批解析失败";
        await progress(tabId, {
          title: `第 ${i + 1}/${batches.length} 批失败`,
          percent: percentBase + 40,
          log: err,
          level: "err",
          canRetry: true,
          busy: true,
        });
        // 等待用户重试/跳过
        const decision = await waitUserDecision();
        if (decision === "skip") {
          await progress(tabId, {
            log: `已跳过第 ${i + 1} 批`,
            level: "warn",
            canRetry: false,
          });
          doneBatch = true;
        }
        // retry → loop again
      }
    }

    if (i < batches.length - 1) await sleep(800);
  }

  await sendToTab(tabId, {
    type: "BATCH_DONE",
    items: Array.from(merged.values()),
  });
  job = null;
}

function waitUserDecision() {
  return new Promise((resolve) => {
    if (!job) {
      resolve("skip");
      return;
    }
    job.waitingDecision = resolve;
  });
}

async function openDrawerOnActive() {
  const tab = await ensureTrackTab();
  // 新标签或刚加载时多等一会，并重试注入
  let lastErr = null;
  for (let i = 0; i < 8; i++) {
    await sleep(350 + i * 150);
    try {
      await sendToTab(tab.id, { type: "OPEN_DRAWER" });
      return tab;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("无法在页面注入抽屉，请刷新 17TRACK 页面后重试");
}

chrome.action.onClicked.addListener(() => {
  openDrawerOnActive().catch((e) => console.error(e));
});

async function readJob() {
  const data = await chrome.storage.session.get("t17job");
  return data.t17job || null;
}

async function writeJob(job) {
  if (!job) {
    await chrome.storage.session.remove("t17job");
    return;
  }
  await chrome.storage.session.set({ t17job: job });
}

async function continueAfterLoad(tabId) {
  const job = await readJob();
  if (!job || job.tabId !== tabId || job.phase !== "submitted" || job.busy) return;
  job.busy = true;
  await writeJob(job);
  await sleep(1000);
  let resp = null;
  for (let i = 0; i < 12; i++) {
    try {
      resp = await sendToTab(tabId, {
        type: "COLLECT_NOW",
        expectedNos: job.batches[job.index] || [],
      });
      if (resp) break;
    } catch (e) {
      await sleep(400);
    }
  }
  const fresh = await readJob();
  if (!resp || !resp.ok) {
    if (fresh) {
      fresh.busy = false;
      await writeJob(fresh);
    }
    return;
  }
  if (!fresh || fresh.phase !== "submitted") return;
  const items = (resp && resp.items) || [];
  const merged = fresh.merged || [];
  const seen = new Set(merged.map((it) => it.trackingNo));
  for (const it of items) {
    if (!it || !it.trackingNo) continue;
    if (seen.has(it.trackingNo)) {
      const idx = merged.findIndex((x) => x.trackingNo === it.trackingNo);
      if (idx >= 0) merged[idx] = it;
    } else {
      merged.push(it);
      seen.add(it.trackingNo);
    }
  }
  const nextIndex = fresh.index + 1;
  if (nextIndex < fresh.batches.length) {
    const next = {
      ...fresh,
      merged,
      index: nextIndex,
      phase: "idle",
      busy: false,
    };
    await writeJob(next);
    await sendToTab(tabId, {
      type: "SHOW_PARTIAL",
      items: merged,
      job: next,
      numbersText: fresh.numbersText || "",
    });
    await submitBatch(tabId, next);
    return;
  }
  await writeJob(null);
  await sendToTab(tabId, {
    type: "SHOW_DONE",
    items: merged,
    numbersText: fresh.numbersText || "",
  });
}

async function submitBatch(tabId, job) {
  const batch = job.batches[job.index];
  const next = { ...job, phase: "submitted", busy: false, tabId };
  await writeJob(next);
  try {
    await sendToTab(tabId, {
      type: "SUBMIT_BATCH",
      batch,
      index: job.index,
      total: job.batches.length,
      numbersText: job.numbersText || "",
    });
  } catch (e) {
    // 页面若马上刷新，消息会中断，等 onUpdated 再抓
  }
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "complete") return;
  if (!tab.url || !/17track\.net/i.test(tab.url)) return;
  continueAfterLoad(tabId).catch((e) => console.error(e));
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === "RUN_BATCHES") {
    const tabId = sender.tab && sender.tab.id;
    if (!tabId) {
      sendResponse({ ok: false, error: "找不到标签页" });
      return true;
    }
    const batches = msg.batches || [];
    const numbersText = msg.numbersText || batches.flat().join("\n");
    writeJob({
      tabId,
      batches,
      index: 0,
      phase: "idle",
      busy: false,
      merged: [],
      numbersText,
    })
      .then(() =>
        submitBatch(tabId, {
          tabId,
          batches,
          index: 0,
          phase: "idle",
          merged: [],
          numbersText,
        })
      )
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  }

  if (msg.type === "START_BATCH_QUERY") {
    (async () => {
      try {
        const tab =
          (sender.tab && sender.tab.id && sender.tab) ||
          (await ensureTrackTab());
        const tabId = tab.id;
        const batches = msg.batches || [];
        if (!batches.length) {
          sendResponse({ ok: false, error: "没有批次" });
          return;
        }
        sendResponse({ ok: true });
        runBatches(tabId, batches).catch(async (e) => {
          await progress(tabId, {
            log: String(e.message || e),
            level: "err",
            title: "分批任务失败",
            busy: false,
            canRetry: false,
          });
          job = null;
        });
      } catch (e) {
        sendResponse({ ok: false, error: String(e.message || e) });
      }
    })();
    return true;
  }

  if (msg.type === "RETRY_BATCH") {
    if (job && job.waitingDecision) {
      const r = job.waitingDecision;
      job.waitingDecision = null;
      r("retry");
    }
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "SKIP_BATCH") {
    if (job && job.waitingDecision) {
      const r = job.waitingDecision;
      job.waitingDecision = null;
      r("skip");
    }
    sendResponse({ ok: true });
    return true;
  }
});
