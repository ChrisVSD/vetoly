// Elements the user hid with the zapper. They apply even when protection is paused.
const zapId = "vetoly-zapped";
function applyZapped() {
  const host = location.hostname.replace(/^www\./, "");
  chrome.storage.local.get({ zapped: {} }, ({ zapped }) => {
    const selectors = zapped[host] || [];
    let style = document.getElementById(zapId);
    if (!selectors.length) { style?.remove(); return; }
    if (!style) {
      style = document.createElement("style");
      style.id = zapId;
      (document.head || document.documentElement).append(style);
    }
    style.textContent = selectors.map(selector => `${selector}{display:none!important}`).join("\n");
  });
}
applyZapped();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.zapped) applyZapped();
});

const styleId = "vetoly-cosmetic-rules";
let cosmeticObserver;
let enabledState = true;
let cachedCss = null;

// The service worker owns the packaged and downloaded rules and sends each frame only its own.
// Pages cannot request the rules file, so they cannot use it to detect the extension.
const cosmeticRulesPromise = new Promise(resolve => {
  chrome.runtime.sendMessage({ action: "getCosmeticRules" }, response => {
    resolve(!chrome.runtime.lastError && Array.isArray(response) ? response : []);
  });
});

const cosmeticRules = `
  .adsbygoogle, .adbox, .adsbox, .textads, .banner_ads, .advertisement,
  [id^="yandex_rtb_"], [id*="google_ads"], [id*="taboola-"], [id*="outbrain_"],
  [id^="ad_slot"], [id*="-ad_slot"], [id*="_ad_slot"], [id^="ad-banner"], [id*="-ad-banner"], [id*="_ad-banner"], [class^="ad-container"], [class*=" ad-container"], [class*="-ad-container"], [class*="_ad-container"], [class^="ad-wrapper"], [class*=" ad-wrapper"], [class*="-ad-wrapper"], [class*="_ad-wrapper"],
  [class^="banner-ad"], [class*=" banner-ad"], [class*="-banner-ad"], [class*="_banner-ad"], [class^="ad-banner"], [class*=" ad-banner"], [class*="-ad-banner"], [class*="_ad-banner"], [class^="ad-slot"], [class*=" ad-slot"], [class*="-ad-slot"], [class*="_ad-slot"], [class^="ad-box"], [class*=" ad-box"], [class*="-ad-box"], [class*="_ad-box"],
  .ad-unit, .ad-placement, iframe[src*="doubleclick.net"], iframe[src*="googlesyndication.com"],
  iframe[src*="amazon-adsystem.com"], object[data*="/banners/"][data*="ads"],
  embed[src*="/banners/"][src*="ads"], img[src*="/banners/"][src*="ads"],
  [id*="anti-adblock" i], [class*="anti-adblock" i],
  [id*="adblock-overlay" i], [class*="adblock-overlay" i],
  [id*="adblock-warning" i], [class*="adblock-warning" i],
  .adblock-notice, .adblock-modal, .adblocker-overlay {
    display: none !important;
  }
`;

function ruleMatchesPage(rule) {
  if (!rule.domains?.length) return true;
  const hostname = location.hostname.toLowerCase();
  return rule.domains.some(domain => {
    const normalized = String(domain).toLowerCase().replace(/^\*\./, "");
    return hostname === normalized || hostname.endsWith(`.${normalized}`);
  });
}

function validSelector(selector) {
  if (!selector || selector.length > 1000 || /[{};]/.test(selector)) return false;
  try {
    document.querySelector(selector);
    return true;
  } catch {
    return false;
  }
}

function buildPageRules(rules) {
  const pageRules = rules
    .filter(ruleMatchesPage)
    .filter(rule => !rule.exception)
    .map(rule => rule.selector);
  const exceptionSelectors = new Set(rules
    .filter(rule => rule.exception && ruleMatchesPage(rule))
    .map(rule => rule.selector));
  return pageRules
    .filter(selector => !exceptionSelectors.has(selector))
    .filter(validSelector)
    .map(selector => `${selector} { display: none !important; }`)
    .join("\n");
}

// Builds the full cosmetic CSS exactly once per page load and caches it.
// CSS selectors keep matching newly-added elements automatically once they
// are in a <style> tag, so there is no need to ever recompute this per DOM
// mutation - doing so used to run ~21k document.querySelector() validations
// on every DOM change, which was very costly on highly dynamic pages.
async function buildCss() {
  if (cachedCss !== null) return cachedCss;
  const rules = await cosmeticRulesPromise;
  const css = `${cosmeticRules}\n${buildPageRules(rules)}`;
  cachedCss = css;
  return css;
}

function injectStyle(css) {
  let style = document.getElementById(styleId);
  if (!style) {
    style = document.createElement("style");
    style.id = styleId;
    (document.head || document.documentElement).appendChild(style);
  }
  style.textContent = css;
  return style;
}

function stopObserver() {
  cosmeticObserver?.disconnect();
  cosmeticObserver = undefined;
}

// Some anti-adblock scripts try to remove our <style> tag. We only need to
// notice that and re-inject the already-computed CSS (cheap), never
// recompute it. Watching just <head> without `subtree` keeps this listener
// nearly free even on pages with constant unrelated DOM churn (e.g. YouTube).
function startObserver() {
  stopObserver();
  if (!enabledState) return;
  const style = document.getElementById(styleId);
  const root = style?.parentNode || document.head || document.documentElement;
  if (!root) return;
  cosmeticObserver = new MutationObserver(() => {
    if (enabledState && cachedCss !== null && !document.getElementById(styleId)) {
      injectStyle(cachedCss);
    }
  });
  cosmeticObserver.observe(root, { childList: true });
}

async function syncCosmeticFiltering(enabled) {
  enabledState = enabled;
  if (!enabled) {
    stopObserver();
    document.getElementById(styleId)?.remove();
    return;
  }
  if (!document.getElementById(styleId)) {
    const css = await buildCss();
    if (!enabledState) return;
    injectStyle(css);
  }
  startObserver();
}

function refreshState() {
  chrome.runtime.sendMessage({ action: "getState" }, state => {
    if (!chrome.runtime.lastError && state) void syncCosmeticFiltering(state.active);
  });
}
refreshState();
chrome.runtime.onMessage.addListener(message => {
  if (message.action === "stateChanged") refreshState();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.enabled) refreshState();
});
