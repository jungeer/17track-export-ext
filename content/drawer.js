/** 右侧抽屉 UI */
(function (global) {
  const ROOT_ID = "t17-drawer-root";

  function parseInputNumbers(raw) {
    const parts = String(raw || "")
      .split(/[\s,;，；\n\r\t]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const seen = new Set();
    const unique = [];
    let dup = 0;
    for (const p of parts) {
      const key = p.toUpperCase();
      if (seen.has(key)) {
        dup += 1;
        continue;
      }
      seen.add(key);
      unique.push(p);
    }
    return { numbers: unique, duplicatesRemoved: dup };
  }

  function chunk(arr, size) {
    const out = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  }

  function ensureDom() {
    let root = document.getElementById(ROOT_ID);
    if (root) return root;

    root = document.createElement("div");
    root.id = ROOT_ID;
    root.innerHTML = `
      <aside id="t17-drawer" aria-label="17TRACK 导出">
        <div class="t17-header">
          <h1>17TRACK 查询导出</h1>
          <button type="button" class="t17-close" data-action="close" aria-label="关闭">×</button>
        </div>
        <div class="t17-body">
          <label class="t17-label">粘贴追踪号（换行 / 逗号 / 空格）</label>
          <textarea class="t17-textarea" id="t17-input" placeholder="000300077803&#10;400350941511&#10;..."></textarea>
          <div class="t17-meta" id="t17-input-meta">已识别 0 个 · 将拆成 0 批</div>
          <div class="t17-actions">
            <button type="button" class="t17-btn" data-action="start-batch">开始查询并导出</button>
            <button type="button" class="t17-btn secondary" data-action="export-page">导出当前页</button>
          </div>

          <div class="t17-progress-wrap">
            <div class="t17-progress-title" id="t17-progress-title">待命</div>
            <div class="t17-bar"><i id="t17-progress-bar"></i></div>
            <div class="t17-log" id="t17-log"></div>
            <div class="t17-actions" style="margin:10px 0 0">
              <button type="button" class="t17-btn ghost" data-action="retry-batch" disabled>重试本批</button>
              <button type="button" class="t17-btn ghost" data-action="skip-batch" disabled>跳过本批</button>
            </div>
          </div>

          <div class="t17-stats">
            <div class="t17-stat is-summary"><div class="k">汇总</div><div class="v" id="t17-stat-summary">0</div></div>
            <div class="t17-stat is-exception"><div class="k">异常</div><div class="v" id="t17-stat-exception">0</div></div>
            <div class="t17-stat is-alert"><div class="k">状态异常</div><div class="v" id="t17-stat-alert">0</div></div>
            <div class="t17-stat is-stale"><div class="k">近3天无更新</div><div class="v" id="t17-stat-stale">0</div></div>
          </div>

          <div class="t17-tabs">
            <button type="button" class="t17-tab active" data-tab="summary">汇总</button>
            <button type="button" class="t17-tab" data-tab="exception">异常</button>
          </div>
          <div class="t17-table-wrap">
            <table class="t17-table" id="t17-table">
              <thead></thead>
              <tbody></tbody>
            </table>
          </div>

          <div class="t17-export-row">
            <button type="button" class="t17-btn" data-action="dl-excel" disabled>下载 Excel</button>
            <button type="button" class="t17-btn secondary" data-action="dl-csv" disabled>下载 CSV</button>
            <button type="button" class="t17-btn secondary" data-action="copy-md" disabled>复制 Markdown</button>
            <button type="button" class="t17-btn secondary" data-action="copy-text" disabled>复制文本</button>
          </div>
        </div>
      </aside>
      <div class="t17-toast" id="t17-toast"></div>
    `;
    document.documentElement.appendChild(root);
    return root;
  }

  function createDrawer(handlers) {
    const root = ensureDom();
    const drawer = root.querySelector("#t17-drawer");
    const input = root.querySelector("#t17-input");
    const inputMeta = root.querySelector("#t17-input-meta");
    const logEl = root.querySelector("#t17-log");
    const progressTitle = root.querySelector("#t17-progress-title");
    const progressBar = root.querySelector("#t17-progress-bar");
    const toastEl = root.querySelector("#t17-toast");

    let state = {
      tab: "summary",
      summary: [],
      exceptions: [],
      stats: { total: 0, exception: 0, status_alert: 0, stale_3d: 0 },
      busy: false,
      canRetry: false,
      locked: false,
    };

    function toast(msg) {
      toastEl.textContent = msg;
      toastEl.classList.add("show");
      setTimeout(() => toastEl.classList.remove("show"), 2200);
    }

    function setBusy(busy) {
      state.busy = busy;
      state.locked = busy;
      root.querySelectorAll("[data-action='start-batch'], [data-action='export-page']").forEach((b) => {
        b.disabled = busy;
      });
    }

    function updateInputMeta() {
      const { numbers, duplicatesRemoved } = parseInputNumbers(input.value);
      const batches = Math.ceil(numbers.length / 40) || 0;
      inputMeta.textContent = `已识别 ${numbers.length} 个 · 将拆成 ${batches} 批${
        duplicatesRemoved ? ` · 已去重 ${duplicatesRemoved}` : ""
      }`;
      return numbers;
    }

    function clearLog() {
      logEl.innerHTML = "";
    }

    function appendLog(line, level) {
      const span = document.createElement("div");
      if (level) span.className = level;
      const ts = new Date().toLocaleTimeString();
      span.textContent = `[${ts}] ${line}`;
      logEl.appendChild(span);
      logEl.scrollTop = logEl.scrollHeight;
    }

    function setProgress({ title, percent, canRetry }) {
      if (title != null) progressTitle.textContent = title;
      if (percent != null) progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
      if (canRetry != null) {
        state.canRetry = canRetry;
        root.querySelector("[data-action='retry-batch']").disabled = !canRetry || state.busy;
        root.querySelector("[data-action='skip-batch']").disabled = !canRetry || state.busy;
      }
    }

    function renderTable() {
      const table = root.querySelector("#t17-table");
      const thead = table.querySelector("thead");
      const tbody = table.querySelector("tbody");
      const isEx = state.tab === "exception";
      const list = isEx ? state.exceptions : state.summary;
      thead.innerHTML = isEx
        ? `<tr><th>追踪号</th><th>状态</th><th>最近更新</th><th>异常原因</th></tr>`
        : `<tr><th>追踪号</th><th>状态</th><th>承运商</th><th>最近更新</th><th>最近轨迹</th></tr>`;
      tbody.innerHTML = list
        .map((it) => {
          if (isEx) {
            return `<tr>
              <td>${escapeHtml(it.trackingNo)}</td>
              <td>${escapeHtml(it.status)}</td>
              <td>${escapeHtml(it.latestTime || "-")}</td>
              <td>${escapeHtml(Track17Format.reasonText(it))}</td>
            </tr>`;
          }
          return `<tr>
            <td>${escapeHtml(it.trackingNo)}</td>
            <td>${escapeHtml(it.status)}${it.daysLabel ? ` (${escapeHtml(it.daysLabel)})` : ""}</td>
            <td>${escapeHtml(it.carrier || "-")}</td>
            <td>${escapeHtml(it.latestTime || "-")}</td>
            <td>${escapeHtml(it.latestText || it.parseError || "-")}</td>
          </tr>`;
        })
        .join("");
    }

    function setResults(payload) {
      state.summary = payload.summary || [];
      state.exceptions = payload.exceptions || [];
      state.stats = payload.stats || state.stats;
      root.querySelector("#t17-stat-summary").textContent = String(state.stats.total || 0);
      root.querySelector("#t17-stat-exception").textContent = String(state.stats.exception || 0);
      root.querySelector("#t17-stat-alert").textContent = String(state.stats.status_alert || 0);
      root.querySelector("#t17-stat-stale").textContent = String(state.stats.stale_3d || 0);
      const has = state.summary.length > 0;
      root.querySelectorAll("[data-action='dl-excel'],[data-action='dl-csv'],[data-action='copy-md'],[data-action='copy-text']").forEach((b) => {
        b.disabled = !has;
      });
      renderTable();
    }

    function escapeHtml(s) {
      return String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function placeOnDocument() {
      if (root.parentElement !== document.documentElement) {
        document.documentElement.appendChild(root);
      }
    }

    function open() {
      placeOnDocument();
      document.documentElement.classList.add("t17-split");
      root.classList.add("t17-open");
      try {
        sessionStorage.setItem("t17-keep-drawer", "1");
      } catch (e) {}
      updateInputMeta();
    }

    function park() {}
    function unpark() {}

    function close(force) {
      if (state.locked && !force) return;
      root.classList.remove("t17-open");
      document.documentElement.classList.remove("t17-split");
      if (handlers.onClose) handlers.onClose();
    }

    function isOpen() {
      return root.classList.contains("t17-open");
    }

    input.addEventListener("input", updateInputMeta);

    root.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-action], [data-tab]");
      if (!btn) return;
      const action = btn.getAttribute("data-action");
      const tab = btn.getAttribute("data-tab");
      if (tab) {
        state.tab = tab;
        root.querySelectorAll(".t17-tab").forEach((t) => t.classList.toggle("active", t.getAttribute("data-tab") === tab));
        renderTable();
        return;
      }
      if (action === "close") close();
      if (action === "start-batch" && handlers.onStartBatch) {
        const raw = input.value;
        const numbers = updateInputMeta();
        if (!numbers.length) {
          toast("请先粘贴追踪号");
          return;
        }
        handlers.onStartBatch(numbers, raw);
      }
      if (action === "export-page" && handlers.onExportPage) handlers.onExportPage();
      if (action === "retry-batch" && handlers.onRetryBatch) handlers.onRetryBatch();
      if (action === "skip-batch" && handlers.onSkipBatch) handlers.onSkipBatch();
      if (action === "dl-excel") {
        try {
          Track17Export.downloadExcel(state.summary, state.exceptions);
          toast("Excel 已下载");
        } catch (err) {
          toast(String(err.message || err));
        }
      }
      if (action === "dl-csv") {
        Track17Export.downloadCsv(state.summary, state.exceptions);
        toast("CSV 已下载");
      }
      if (action === "copy-md") {
        const ok = await Track17Export.copyText(
          Track17Format.toMarkdown(state.summary, state.exceptions)
        );
        toast(ok ? "Markdown 已复制" : "复制失败");
      }
      if (action === "copy-text") {
        const ok = await Track17Export.copyText(
          Track17Format.toPlainText(state.summary, state.exceptions)
        );
        toast(ok ? "文本已复制" : "复制失败");
      }
    });

    return {
      open,
      close,
      park,
      unpark,
      isOpen,
      setBusy,
      clearLog,
      appendLog,
      setProgress,
      setResults,
      toast,
      updateInputMeta,
      parseInputNumbers,
      chunk,
      getText: () => input.value,
      setText: (text) => {
        if (!text) return;
        input.value = text;
        updateInputMeta();
      },
      getInputNumbers: () => parseInputNumbers(input.value).numbers,
    };
  }

  global.Track17Drawer = { createDrawer, parseInputNumbers, chunk };
})(typeof window !== "undefined" ? window : globalThis);
