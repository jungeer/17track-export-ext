/** CSV / Excel 导出 */
(function (global) {
  function reasonText(item) {
    return global.Track17Format
      ? Track17Format.reasonText(item)
      : (item.exceptionReasons || []).join(",");
  }

  function rowOf(item, withReason) {
    const base = {
      追踪号: item.trackingNo || "",
      状态: item.status || "",
      天数: item.daysLabel || "",
      承运商: item.carrier || "",
      最近更新时间: item.latestTime || "",
      最近轨迹: item.latestText || "",
      解析备注: item.parseError || "",
    };
    if (withReason) base.异常原因 = reasonText(item);
    return base;
  }

  function toCsv(rows) {
    if (!rows.length) return "\uFEFF";
    const keys = Object.keys(rows[0]);
    const esc = (v) => {
      const s = String(v ?? "");
      if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const lines = [keys.join(",")].concat(
      rows.map((r) => keys.map((k) => esc(r[k])).join(","))
    );
    return "\uFEFF" + lines.join("\n");
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function downloadCsv(summary, exceptions) {
    const sRows = (summary || []).map((it) => rowOf(it, false));
    const eRows = (exceptions || []).map((it) => rowOf(it, true));
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    downloadBlob(
      `17track-summary-${stamp}.csv`,
      new Blob([toCsv(sRows)], { type: "text/csv;charset=utf-8" })
    );
    downloadBlob(
      `17track-exception-${stamp}.csv`,
      new Blob([toCsv(eRows)], { type: "text/csv;charset=utf-8" })
    );
  }

  function downloadExcel(summary, exceptions) {
    if (typeof XLSX === "undefined") {
      throw new Error("XLSX 未加载");
    }
    const sRows = (summary || []).map((it) => rowOf(it, false));
    const eRows = (exceptions || []).map((it) => rowOf(it, true));
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(sRows.length ? sRows : [{ 追踪号: "" }]);
    const ws2 = XLSX.utils.json_to_sheet(
      eRows.length ? eRows : [{ 追踪号: "", 异常原因: "" }]
    );
    const summaryWidths = [
      { wch: 24 },
      { wch: 16 },
      { wch: 14 },
      { wch: 16 },
      { wch: 22 },
      { wch: 56 },
      { wch: 28 },
    ];
    ws1["!cols"] = summaryWidths;
    ws2["!cols"] = summaryWidths.concat([{ wch: 24 }]);
    XLSX.utils.book_append_sheet(wb, ws1, "汇总");
    XLSX.utils.book_append_sheet(wb, ws2, "异常");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    XLSX.writeFile(wb, `17track-export-${stamp}.xlsx`);
  }

  function downloadMarkdown(summary, exceptions) {
    const md = global.Track17Format
      ? Track17Format.toMarkdown(summary, exceptions)
      : "";
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    downloadBlob(
      `17track-export-${stamp}.md`,
      new Blob([md], { type: "text/markdown;charset=utf-8" })
    );
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    }
  }

  global.Track17Export = {
    downloadCsv,
    downloadExcel,
    downloadMarkdown,
    copyText,
    rowOf,
    toCsv,
  };
})(typeof window !== "undefined" ? window : globalThis);
