/** Markdown / 纯文本格式化 */
(function (global) {
  function reasonText(item) {
    if (global.Track17Classify && Track17Classify.reasonLabel) {
      return Track17Classify.reasonLabel(item.exceptionReasons || []);
    }
    return (item.exceptionReasons || []).join(",");
  }

  function toMarkdown(summary, exceptions) {
    const rows = (list, withReason) => {
      const head = withReason
        ? "| 追踪号 | 状态 | 承运商 | 最近更新 | 最近轨迹 | 异常原因 |\n|---|---|---|---|---|---|"
        : "| 追踪号 | 状态 | 承运商 | 最近更新 | 最近轨迹 |\n|---|---|---|---|---|";
      const body = list
        .map((it) => {
          const base = `| ${it.trackingNo} | ${it.status}${
            it.daysLabel ? ` (${it.daysLabel})` : ""
          } | ${it.carrier || "-"} | ${it.latestTime || "-"} | ${(
            it.latestText ||
            it.parseError ||
            "-"
          ).replace(/\|/g, "/")} |`;
          return withReason ? `${base} ${reasonText(it)} |` : base;
        })
        .join("\n");
      return `${head}\n${body || "| (空) | | | | |"}`;
    };
    return [
      "## 汇总",
      "",
      rows(summary || [], false),
      "",
      "## 异常",
      "",
      rows(exceptions || [], true),
      "",
    ].join("\n");
  }

  function toPlainText(summary, exceptions) {
    const block = (title, list, withReason) => {
      const lines = [`【${title}】共 ${list.length} 条`];
      list.forEach((it, i) => {
        lines.push(
          `${i + 1}. ${it.trackingNo} | ${it.status}${
            it.daysLabel ? `(${it.daysLabel})` : ""
          } | ${it.carrier || "-"} | ${it.latestTime || "-"} | ${
            it.latestText || it.parseError || "-"
          }${withReason ? ` | ${reasonText(it)}` : ""}`
        );
      });
      return lines.join("\n");
    };
    return [
      block("汇总", summary || [], false),
      "",
      block("异常", exceptions || [], true),
    ].join("\n");
  }

  global.Track17Format = { toMarkdown, toPlainText, reasonText };
})(typeof window !== "undefined" ? window : globalThis);
