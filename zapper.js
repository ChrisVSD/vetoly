// Vetoly element zapper: the user clicks an element and it stays hidden on that site.
(() => {
  "use strict";
  if (window.__vetolyZapper) return;
  window.__vetolyZapper = true;
  const t = key => chrome.i18n.getMessage(key) || key;
  const host = location.hostname.replace(/^www\./, "");

  const box = document.createElement("div");
  const tip = document.createElement("div");
  box.style.cssText = "position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #d93025;background:rgba(217,48,37,.15);display:none";
  tip.style.cssText = "position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);padding:8px 14px;border-radius:6px;background:#202124;color:#fff;font:13px system-ui,sans-serif;pointer-events:none";
  tip.textContent = t("zapHelp");
  document.documentElement.append(box, tip);

  const ignore = el => !el || el === document.documentElement || el === document.body || el === box || el === tip;

  function selectorFor(element) {
    const parts = [];
    for (let node = element; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      if (node.id && !/\d{4,}/.test(node.id)) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      let part = node.localName;
      const classes = [...node.classList].filter(name => name.length < 30 && !/\d{3,}/.test(name)).slice(0, 2);
      part += classes.map(name => `.${CSS.escape(name)}`).join("");
      const siblings = [...(node.parentElement?.children || [])].filter(item => item.localName === node.localName);
      if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      parts.unshift(part);
      const selector = parts.join(" > ");
      try {
        if (document.querySelectorAll(selector).length === 1) return selector;
      } catch { /* keep climbing */ }
    }
    return parts.join(" > ");
  }

  function onMove(event) {
    const el = event.target;
    if (ignore(el)) { box.style.display = "none"; return; }
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display: "block", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  }

  function stop() {
    document.removeEventListener("mousemove", onMove, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKey, true);
    box.remove();
    tip.remove();
    window.__vetolyZapper = false;
  }

  async function onClick(event) {
    event.preventDefault();
    event.stopPropagation();
    const el = event.target;
    if (ignore(el)) return;
    const selector = selectorFor(el);
    const { zapped = {} } = await chrome.storage.local.get({ zapped: {} });
    zapped[host] = [...new Set([...(zapped[host] || []), selector])];
    await chrome.storage.local.set({ zapped });
    stop();
  }

  function onKey(event) {
    if (event.key === "Escape") stop();
  }

  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKey, true);
})();
