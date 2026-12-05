/** 汇总 / 异常分类 */
(function (global) {
  const ABNORMAL_STATUS = new Set([
    "Alert",
    "Undelivered",
    "Expired",
    "Not found",
  ]);

  function startOfLocalDay(d) {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  }

  function daysBetween(fromIso, toDate) {
    if (!fromIso) return null;
    const a = startOfLocalDay(new Date(fromIso));
    const b = startOfLocalDay(toDate || new Date());
    if (Number.isNaN(a.getTime())) return null;
    return Math.floor((b - a) / 86400000);
  }

  function classifyItem(item, now) {
    const reasons = [];
    const status = item.status || "";
    const delivered = status === "Delivered";

    if (ABNORMAL_STATUS.has(status) || item.isAlert) {
      reasons.push("status_alert");
    }
    const text = `${item.latestText || ""} ${item.rawSnippet || ""}`;
    if (/package exception|order canceled|order cancelled|cancelled|canceled/i.test(text)) {
      if (!reasons.includes("status_alert")) reasons.push("status_alert");
    }

    const staleDays = daysBetween(item.lastUpdateAt, now);
    if (!delivered && staleDays != null && staleDays >= 3) {
      reasons.push("stale_3d");
    }

    return {
      ...item,
      exceptionReasons: reasons,
      isException: reasons.length > 0,
      staleDays,
    };
  }

  function classifyAll(items, now) {
    const classified = (items || []).map((it) => classifyItem(it, now || new Date()));
    const summary = classified.slice();
    const exceptions = classified.filter((it) => it.isException);
    const stats = {
      total: summary.length,
      exception: exceptions.length,
      status_alert: exceptions.filter((e) =>
        e.exceptionReasons.includes("status_alert")
      ).length,
      stale_3d: exceptions.filter((e) => e.exceptionReasons.includes("stale_3d"))
        .length,
    };
    return { summary, exceptions, stats };
  }

  function reasonLabel(reasons) {
    const map = {
      status_alert: "状态异常",
      stale_3d: "近3天无更新",
    };
    return (reasons || []).map((r) => map[r] || r).join("；");
  }

  global.Track17Classify = { classifyAll, classifyItem, reasonLabel, daysBetween };
})(typeof window !== "undefined" ? window : globalThis);
