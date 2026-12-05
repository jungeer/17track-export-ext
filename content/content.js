/** Content script：抽屉 + 解析 + 页内分批查询（不靠改 URL，避免抽屉被冲掉） */
(function () {
  if (window.__t17ExportLoaded) return;
  window.__t17ExportLoaded = true;

  let mergedByNo = new Map();
  let batchJob = null; // { batches, index, aborted }

  const drawer = Track17Drawer.createDrawer({
    onStartBatch: (numbers, raw) => startBatchQuery(numbers, raw),
    onExportPage: () => exportCurrentPage(),
    onRetryBatch: () => retryOrSkip("retry"),
    onSkipBatch: () => retryOrSkip("skip"),
    onClose: () => sessionStorage.removeItem("t17-keep-drawer"),
  });

  function rememberInput(text) {
    if (!text) return;
    try {
      sessionStorage.setItem("t17input", text);
    } catch (e) {}
    chrome.storage.local.set({ t17input: text });
  }

  function restoreInput() {
    // 输入框里已经有内容时不要覆盖，避免把用户刚粘贴的号码换成旧记录
    if (drawer.getText && drawer.getText().trim()) return;
    const apply = (text) => {
      if (!text || (drawer.getText && drawer.getText().trim())) return;
      drawer.setText(text);
    };
    try {
      apply(sessionStorage.getItem("t17input"));
    } catch (e) {}
    chrome.storage.local.get("t17input").then((data) => apply(data && data.t17input));
  }

  const openDrawer = drawer.open.bind(drawer);
  drawer.open = function () {
    const result = openDrawer();
    restoreInput();
    return result;
  };

  function pinDrawer() {
    const obs = new MutationObserver(() => {
      if (
        !document.getElementById("t17-drawer-root") &&
        sessionStorage.getItem("t17-keep-drawer") === "1"
      ) {
        drawer.open();
      }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
  }
  pinDrawer();
  if (sessionStorage.getItem("t17-keep-drawer") === "1") {
    drawer.open();
    restoreInput();
  }

  function saveJob(job) {
    try {
      sessionStorage.setItem("t17-batch-job", JSON.stringify(job));
    } catch (e) {}
    chrome.storage.session.set({ t17job: job });
  }

  function loadJob() {
    try {
      return JSON.parse(sessionStorage.getItem("t17-batch-job") || "null");
    } catch (e) {
      return null;
    }
  }

  function clearJob() {
    try {
      sessionStorage.removeItem("t17-batch-job");
    } catch (e) {}
    chrome.storage.session.remove("t17job");
  }

  function applyClassifyAndShow(items) {
    const result = Track17Classify.classifyAll(items);
    drawer.setResults(result);
    drawer.appendLog(
      `分类完成：汇总 ${result.stats.total}，异常 ${result.stats.exception}（状态异常 ${result.stats.status_alert} / 近3天无更新 ${result.stats.stale_3d}）`,
      "ok"
    );
    return result;
  }

  function mergeItems(list) {
    for (const it of list || []) {
      if (!it || !it.trackingNo) continue;
      mergedByNo.set(it.trackingNo, it);
    }
    return Array.from(mergedByNo.values());
  }

  function setNativeValue(el, value) {
    const proto = window.HTMLTextAreaElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function ensureSearchPanelVisible() {
    const aside = document.querySelector("#yq-tracking-search")?.closest("aside");
    if (!aside) return;
    // 窄屏时站点用 max-[1310px]:hidden 把右侧查询栏藏掉，查询前强制显示
    aside.style.setProperty("display", "flex", "important");
  }

  /**
   * 扩展脚本发不出 isTrusted 的系统级鼠标点击，页面会忽略这种“假点击”。
   * 这里改为调用按钮上的 React onClick，效果与用户点 TRACK 相同。
   */
  function triggerTrack(el) {
    const propsKey = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    const onClick = propsKey && el[propsKey] && el[propsKey].onClick;
    if (typeof onClick === "function") {
      onClick({
        preventDefault() {},
        stopPropagation() {},
        persist() {},
        target: el,
        currentTarget: el,
        nativeEvent: {},
        type: "click",
        button: 0,
      });
      return "page-handler";
    }
    el.click();
    return "dom-click";
  }

  function pasteIntoTextarea(ta, text) {
    ta.focus();
    ta.select();
    const proto = window.HTMLTextAreaElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) desc.set.call(ta, text);
    else ta.value = text;
    ta.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: text })
    );
    ta.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function findTrackInput() {
    return (
      document.querySelector("#tracking-search-editor textarea") ||
      document.querySelector("#yq-tracking-search textarea")
    );
  }

  function findTrackButton() {
    const scope = document.querySelector("#yq-tracking-search");
    if (!scope) return null;
    const buttons = [...scope.querySelectorAll("button")];
    const explicit = buttons.filter((b) => b.getAttribute("type") === "submit");
    if (explicit.length) return explicit[explicit.length - 1];
    // 站点没写 type，查询按钮是该区域最后一个
    return buttons[buttons.length - 1] || null;
  }

  async function submitBatchOnPage(batch, opts) {
    const skipSubmit = opts && opts.skipSubmit;
    if (!skipSubmit) {
      ensureSearchPanelVisible();
      const ta = findTrackInput();
      const btn = findTrackButton();
      if (!ta) throw new Error("找不到追踪号输入框");
      if (!btn) throw new Error("找不到 Track 按钮");
      pasteIntoTextarea(ta, batch.join("\n"));
      await sleep(200);
      triggerTrack(btn);
      await sleep(700);
    }

    const items = await Track17Parse.waitForResults({
      timeoutMs: 50000,
      minCount: batch.length,
      expectedNos: batch,
    });

    // 只保留本批
    const set = new Set(batch.map((x) => x.toUpperCase()));
    const filtered = items.filter((i) => set.has(String(i.trackingNo).toUpperCase()));
    for (const no of batch) {
      if (!filtered.some((i) => i.trackingNo === no)) {
        const found = items.find(
          (i) => String(i.trackingNo).toUpperCase() === no.toUpperCase()
        );
        filtered.push(
          found || {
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
            parseError: "本批未解析到",
            rawSnippet: "",
          }
        );
      }
    }
    return filtered;
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function exportCurrentPage() {
    drawer.open();
    drawer.setBusy(true);
    drawer.setProgress({ title: "正在解析当前页…", percent: 30, canRetry: false });
    drawer.appendLog("开始解析当前页结果");
    try {
      const items = Track17Parse.parsePage(document);
      mergedByNo = new Map();
      const all = mergeItems(items);
      drawer.setProgress({ title: "解析完成", percent: 100, canRetry: false });
      drawer.appendLog(`当前页解析到 ${all.length} 条`, "ok");
      applyClassifyAndShow(all);
    } catch (e) {
      drawer.appendLog(`解析失败：${e.message || e}`, "err");
      drawer.toast("解析失败");
    } finally {
      drawer.setBusy(false);
    }
  }

  function restoreMerged(list) {
    mergedByNo = new Map();
    mergeItems(list || []);
  }

  async function runJob(job) {
    batchJob = job;
    drawer.open();
    drawer.setBusy(true);
    const input = document.querySelector("#t17-input");
    if (input && !input.value.trim()) {
      input.value = job.batches.flat().join("\n");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    restoreMerged(job.merged);
    const totalBatches = job.batches.length;
    drawer.appendLog(
      job.phase === "submitted"
        ? "页面已刷新，继续抓取这一批结果…"
        : `开始分批查询：共 ${job.batches.flat().length} 个，${totalBatches} 批`
    );

    try {
      for (let i = job.index; i < totalBatches; i++) {
        const batch = job.batches[i];
        const percentBase = (i / totalBatches) * 100;
        batchJob.index = i;

        if (!(job.phase === "submitted" && i === job.index)) {
          drawer.setProgress({
            title: `第 ${i + 1}/${totalBatches} 批：正在提交 ${batch.length} 个…`,
            percent: percentBase + 5,
            canRetry: false,
          });
          drawer.appendLog(`第 ${i + 1} 批：写入号码并查询`);
          ensureSearchPanelVisible();
          const ta = findTrackInput();
          const btn = findTrackButton();
          if (!ta || !btn) throw new Error("找不到查询框或 TRACK 按钮");
          pasteIntoTextarea(ta, batch.join("\n"));
          await sleep(200);
          job.index = i;
          job.phase = "submitted";
          job.merged = Array.from(mergedByNo.values());
          saveJob(job);
          triggerTrack(btn);
          drawer.appendLog("已触发查询。若页面刷新，会自动接着抓取");
          await sleep(800);
        }

        drawer.setProgress({
          title: `第 ${i + 1}/${totalBatches} 批：正在读取结果…`,
          percent: percentBase + 40,
          canRetry: false,
        });
        const items = await submitBatchOnPage(batch, { skipSubmit: true });
        mergeItems(items);
        job.merged = Array.from(mergedByNo.values());
        job.phase = "idle";
        job.index = i + 1;
        saveJob(job);
        applyClassifyAndShow(job.merged);
        drawer.setProgress({
          title: `第 ${i + 1}/${totalBatches} 批完成`,
          percent: ((i + 1) / totalBatches) * 100,
          canRetry: false,
        });
        drawer.appendLog(
          `第 ${i + 1} 批完成：本批 ${items.length} 条，累计 ${job.merged.length}`,
          "ok"
        );
        if (i < totalBatches - 1) await sleep(500);
      }

      clearJob();
      drawer.setProgress({ title: "全部完成", percent: 100, canRetry: false });
      drawer.appendLog("全部分批查询结束", "ok");
      drawer.toast("查询导出完成");
    } catch (e) {
      drawer.appendLog(`抓取中断：${e.message || e}。刷新后会从这一批继续`, "err");
      drawer.toast("查询被页面刷新打断，正在等待继续");
    } finally {
      drawer.setBusy(false);
      batchJob = null;
    }
  }

  async function startBatchQuery(numbers, raw) {
    const batches = Track17Drawer.chunk(numbers, 40);
    const numbersText = String(raw == null ? numbers.join("\n") : raw);
    try {
      sessionStorage.setItem("t17input", numbersText);
    } catch (e) {}
    await new Promise((resolve) => chrome.storage.local.set({ t17input: numbersText }, resolve));
    drawer.setText(numbersText);
    if (drawer.clearLog) drawer.clearLog();
    drawer.setText(numbersText);
    drawer.open();
    drawer.setBusy(true);
    drawer.appendLog(`共 ${numbers.length} 个，拆成 ${batches.length} 批。查询会刷新页面，刷新后自动继续抓取。`);
    chrome.runtime.sendMessage({ type: "RUN_BATCHES", batches, numbersText }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.ok) {
        drawer.appendLog(
          (chrome.runtime.lastError && chrome.runtime.lastError.message) ||
            (resp && resp.error) ||
            "启动查询失败",
          "err"
        );
        drawer.setBusy(false);
      }
    });
  }

  function showItems(items, title) {
    restoreMerged(items);
    applyClassifyAndShow(Array.from(mergedByNo.values()));
    if (title) {
      drawer.setProgress({ title, percent: 100, canRetry: false });
    }
  }

  function waitBatchDecision() {
    return new Promise((resolve) => {
      if (!batchJob) {
        resolve("skip");
        return;
      }
      batchJob.waiting = resolve;
    });
  }

  function retryOrSkip(mode) {
    if (batchJob && batchJob.waiting) {
      const r = batchJob.waiting;
      batchJob.waiting = null;
      r(mode === "retry" ? "retry" : "skip");
      return;
    }
    // 兼容旧 background 消息
    chrome.runtime.sendMessage({
      type: mode === "retry" ? "RETRY_BATCH" : "SKIP_BATCH",
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === "OPEN_DRAWER") {
      drawer.open();
      restoreInput();
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === "SUBMIT_BATCH") {
      (async () => {
        try {
          drawer.open();
          if (msg.numbersText) drawer.setText(msg.numbersText);
          drawer.setBusy(true);
          drawer.appendLog(
            `第 ${(msg.index || 0) + 1}/${msg.total || 1} 批：写入号码并查询（页面刷新后会自动继续）`
          );
          ensureSearchPanelVisible();
          const ta = findTrackInput();
          const btn = findTrackButton();
          if (!ta || !btn) throw new Error("找不到查询框或 TRACK 按钮");
          pasteIntoTextarea(ta, (msg.batch || []).join("\n"));
          await sleep(250);
          triggerTrack(btn);
          sendResponse({ ok: true });
        } catch (e) {
          drawer.appendLog(String(e.message || e), "err");
          sendResponse({ ok: false, error: String(e.message || e) });
        }
      })();
      return true;
    }

    if (msg.type === "COLLECT_NOW") {
      const expected = msg.expectedNos || [];
      Track17Parse.waitForResults({
        timeoutMs: 20000,
        minCount: Math.max(1, expected.length || 1),
        expectedNos: expected,
      })
        .then((items) => {
          drawer.open();
          restoreInput();
          drawer.appendLog(`刷新后抓到 ${items.length} 条`, "ok");
          sendResponse({ ok: true, items });
        })
        .catch((e) => sendResponse({ ok: false, error: String(e.message || e), items: [] }));
      return true;
    }

    if (msg.type === "SHOW_PARTIAL") {
      drawer.open();
      if (msg.numbersText) drawer.setText(msg.numbersText);
      drawer.setBusy(true);
      showItems(msg.items || [], "本批已抓取，继续下一批");
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === "SHOW_DONE") {
      drawer.open();
      if (msg.numbersText) drawer.setText(msg.numbersText);
      showItems(msg.items || [], "全部完成");
      drawer.appendLog("全部分批查询结束", "ok");
      drawer.setBusy(false);
      drawer.toast("查询导出完成");
      clearJob();
      sendResponse({ ok: true });
      return true;
    }

    // 保留：若外部仍发 PROGRESS
    if (msg.type === "PROGRESS") {
      const p = msg.payload || {};
      if (p.log) drawer.appendLog(p.log, p.level);
      drawer.setProgress({
        title: p.title,
        percent: p.percent,
        canRetry: !!p.canRetry,
      });
      if (p.busy === false) drawer.setBusy(false);
      if (p.busy === true) drawer.setBusy(true);
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === "EXPORT_PAGE") {
      exportCurrentPage().then(() => sendResponse({ ok: true }));
      return true;
    }
  });
})();
