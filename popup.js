const t = (key, ...args) => chrome.i18n.getMessage(key, args) || key;
document.documentElement.lang = chrome.i18n.getUILanguage();
document.documentElement.dir = chrome.i18n.getMessage("@@bidi_dir") || "ltr";
document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
document.querySelectorAll("[data-i18n-title]").forEach(el => { el.title = t(el.dataset.i18nTitle); });
document.querySelectorAll("[data-i18n-aria]").forEach(el => { el.setAttribute("aria-label", t(el.dataset.i18nAria)); });

const countEl = document.getElementById("count");
const countLabel = document.getElementById("countLabel");
const resetBtn = document.getElementById("resetBtn");
const toggleSwitch = document.getElementById("toggleSwitch");
const refreshBtn = document.getElementById("refreshBtn");
const updateStatus = document.getElementById("updateStatus");
const errorStatus = document.getElementById("errorStatus");

const scopeStatus = document.getElementById("scopeStatus");
const activeTab = chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => tab);

function send(action, extra = {}) {
  return chrome.runtime.sendMessage({ action, ...extra });
}

function setBusy(busy) {
  toggleSwitch.disabled = busy;
  refreshBtn.disabled = busy;
  resetBtn.disabled = busy;
}

async function loadStatus() {
  try {
    const status = await send("getStatus");
    if (status.error) throw new Error(status.error);

    const url = (await activeTab)?.url || "";
    const web = /^https?:/.test(url);
    const { paused } = await send("getSitePaused", { url });
    toggleSwitch.checked = web && !paused;
    toggleSwitch.disabled = !web;
    scopeStatus.textContent = web
      ? t(paused ? "paused" : "active", new URL(url).hostname)
      : t("unavailable");
    countEl.textContent = "—";
    countLabel.textContent = t("countLabel");
    resetBtn.disabled = true;
    // ISO 8601 date/time formatting keeps this locale-independent and unambiguous.
    const date = status.lastUpdated ? (() => {
      const d = new Date(status.lastUpdated);
      const pad = (num) => String(num).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    })() : t("never");
    const cosmeticCount = status.cosmeticCount || 0;
    updateStatus.textContent = [
      t("statusCounts", status.dynamicCount.toLocaleString(), cosmeticCount.toLocaleString()),
      status.extendedStaticEnabled ? t("statusExtended") : "",
      status.nsfwStaticEnabled || status.nsfwDynamicEnabled ? t("statusNsfw") : "",
      t("statusUpdated", date)
    ].filter(Boolean).join(" · ");
    // The technical detail stays in English so it can be copied into a bug report.
    errorStatus.textContent = status.lastError ? `${t("updateProblem")} (${status.lastError})` : "";

    const pageCounter = await send("getPageBlockedCount");
    countEl.textContent = pageCounter?.available ? pageCounter.count : "—";
    countLabel.textContent = pageCounter?.available ? t("countLabel") : t("counterUnavailable");
    resetBtn.disabled = !pageCounter?.available;
  } catch (error) {
    errorStatus.textContent = `${t("statusError")}: ${error.message}`;
  }
}

async function runToggle(operation) {
  setBusy(true);
  try {
    await operation();
  } catch (error) {
    errorStatus.textContent = error.message;
  } finally {
    setBusy(false);
    await loadStatus();
  }
}

toggleSwitch.addEventListener("change", async () => {
  const paused = !toggleSwitch.checked;
  setBusy(true);
  try {
    const tab = await activeTab;
    const result = await send("setSitePaused", { url: tab.url, paused });
    if (!result?.success) throw new Error(result?.error || t("toggleFailed"));
    await chrome.tabs.reload(tab.id);
  } catch (error) {
    errorStatus.textContent = error.message;
  } finally {
    setBusy(false);
    await loadStatus();
  }
});

const trackingSwitch = document.getElementById("trackingSwitch");
const zapBtn = document.getElementById("zapBtn");
const zapResetBtn = document.getElementById("zapResetBtn");
const hostOf = url => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

async function loadExtras() {
  const tab = await activeTab;
  const web = /^https?:/.test(tab?.url || "");
  trackingSwitch.checked = (await send("getTracking"))?.enabled !== false;
  zapBtn.disabled = !web;
  const { zapped = {} } = await chrome.storage.local.get({ zapped: {} });
  const count = web ? (zapped[hostOf(tab.url)] || []).length : 0;
  zapResetBtn.hidden = count === 0;
  zapResetBtn.textContent = t("zapRestore", String(count));
}

trackingSwitch.addEventListener("change", async () => {
  await send("setTracking", { enabled: trackingSwitch.checked });
});

zapBtn.addEventListener("click", async () => {
  const tab = await activeTab;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["zapper.js"] });
    window.close();
  } catch (error) {
    errorStatus.textContent = error.message;
  }
});

zapResetBtn.addEventListener("click", async () => {
  const tab = await activeTab;
  const { zapped = {} } = await chrome.storage.local.get({ zapped: {} });
  delete zapped[hostOf(tab.url)];
  await chrome.storage.local.set({ zapped });
  await chrome.tabs.reload(tab.id);
  await loadExtras();
});

void loadExtras();

refreshBtn.addEventListener("click", async () => {
  setBusy(true);
  updateStatus.textContent = t("checking");
  try {
    const result = await send("updateRules");
    if (!result?.success) throw new Error(result?.error || "Update failed");
  } catch (error) {
    errorStatus.textContent = error.message;
  } finally {
    setBusy(false);
    await loadStatus();
  }
});

resetBtn.addEventListener("click", async () => {
  setBusy(true);
  try {
    await send("resetCount");
  } finally {
    setBusy(false);
    await loadStatus();
  }
});

void loadStatus();

// Explicit image filter toggle (stored independently from the master switch).
const imageFilterSwitch = document.getElementById("imageFilterSwitch");
chrome.storage.local.get({ imageFilterEnabled: false, imageFilterConsent: false }, ({ imageFilterEnabled, imageFilterConsent }) => {
  imageFilterSwitch.checked = imageFilterEnabled && imageFilterConsent;
});
imageFilterSwitch.addEventListener("change", () => {
  const enabled = imageFilterSwitch.checked;
  chrome.storage.local.set({ imageFilterEnabled: enabled, imageFilterConsent: enabled });
});

// Auto-close of blocked pop-up tabs.
const closePopupsSwitch = document.getElementById("closePopupsSwitch");
chrome.storage.local.get({ closeBlockedPopups: true }, ({ closeBlockedPopups }) => {
  closePopupsSwitch.checked = closeBlockedPopups;
});
closePopupsSwitch.addEventListener("change", () => {
  chrome.storage.local.set({ closeBlockedPopups: closePopupsSwitch.checked });
});
