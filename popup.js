const btn = document.getElementById("open");
const msg = document.getElementById("msg");

function setMsg(text, cls) {
  msg.textContent = text || "";
  msg.className = cls || "";
}

btn.addEventListener("click", async () => {
  btn.disabled = true;
  setMsg("正在打开…");
  try {
    const resp = await chrome.runtime.sendMessage({ type: "OPEN_DRAWER_FROM_POPUP" });
    if (resp && resp.ok) {
      setMsg("已打开抽屉（请看 17TRACK 页面右侧）", "ok");
      setTimeout(() => window.close(), 600);
    } else {
      setMsg((resp && resp.error) || "打开失败", "err");
      btn.disabled = false;
    }
  } catch (e) {
    setMsg(String(e.message || e), "err");
    btn.disabled = false;
  }
});

// 打开 popup 时自动尝试一次
btn.click();
