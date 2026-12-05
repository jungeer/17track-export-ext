/** 汇总 / 异常分类 */
(function (global) {
  const ABNORMAL_CODES = new Set(["0", "00", "20", "35", "50"]);
  const DELIVERED_CODES = new Set(["40"]);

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
    const code = String(item.statusCode || "");
    const delivered = DELIVERED_CODES.has(code);

    if (ABNORMAL_CODES.has(code) || item.isAlert) {
      reasons.push("status_alert");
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
