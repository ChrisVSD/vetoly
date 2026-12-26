const RULES_URL = "https://raw.githubusercontent.com/ChrisVSD/adveto-rules/refs/heads/main/rules-v2.json";
const COSMETIC_RULES_URL = "https://raw.githubusercontent.com/ChrisVSD/adveto-rules/refs/heads/main/cosmetic-v2.json";
const RULESET_ID = "default_rules";
const EXTENDED_RULESET_ID = "extended_rules";
const EXTENDED_RULE_COUNT = 29900;
const NSFW_RULESET_ID = "nsfw_rules";
const NSFW_RULE_COUNT = 29900;
const NSFW_RULES_URL = "https://raw.githubusercontent.com/ChrisVSD/adveto-rules/refs/heads/main/rules-nsfw.json";
const MAX_DYNAMIC_NSFW_RULES = 20000;
// Order matters: the primary ad ruleset is always enabled; spare static quota
// goes to adult-domain protection before the optional extended ad ruleset.
const OPTIONAL_RULESETS = [
  { id: NSFW_RULESET_ID, count: NSFW_RULE_COUNT },
  { id: EXTENDED_RULESET_ID, count: EXTENDED_RULE_COUNT }
];
const UPDATE_ALARM = "updateRulesAlarm";
const UPDATE_INTERVAL_MINUTES = 1440;
const PAUSE_RULE_IDS = [1, 2];
const MAX_DYNAMIC_RULES = 30000;
const MAX_REMOTE_RULES = MAX_DYNAMIC_RULES - PAUSE_RULE_IDS.length;
const DYNAMIC_RULE_ID_OFFSET = 100000;
const STATIC_RULESET_PATHS = {
  default_rules: "rules.json",
  extended_rules: "rules-extra.json",
  nsfw_rules: "rules-nsfw.json"
};

const ALL_RESOURCE_TYPES = ["main_frame", "sub_frame", "stylesheet", "script", "image", "font", "object",
  "xmlhttprequest", "ping", "csp_report", "media", "websocket", "webtransport", "webbundle", "other"];

let pendingOperation = Promise.resolve();
let pendingCount = Promise.resolve();
let packagedBlockRuleIdsPromise;

function runExclusive(operation) {
  const current = pendingOperation.then(operation);
  pendingOperation = current.catch(() => {});
  return current;
}

function setBadge(count, enabled, tabId) {
  const text = enabled ? (count ? (count > 999 ? `${(count / 1000).toFixed(1)}k` : String(count)) : "") : "OFF";
  const details = Number.isInteger(tabId) ? { text, tabId } : { text };
  const color = Number.isInteger(tabId)
    ? { color: enabled ? "#d93025" : "#5f6368", tabId }
    : { color: enabled ? "#d93025" : "#5f6368" };
  void chrome.action.setBadgeText(details);
  void chrome.action.setBadgeBackgroundColor(color);
}

async function applyTrackingPref() {
  const { trackingCleaner = true } = await chrome.storage.local.get({ trackingCleaner: true });
  await chrome.declarativeNetRequest.updateEnabledRulesets(trackingCleaner
    ? { enableRulesetIds: ["tracking_params"] }
    : { disableRulesetIds: ["tracking_params"] });
  return trackingCleaner;
}

// The YouTube data filter runs in the page, so it is registered only while YouTube is not paused.
async function syncYoutubePrune() {
  try {
    if (!chrome.scripting?.registerContentScripts) return;
    const paused = await isSitePaused("https://www.youtube.com/");
    const registered = await chrome.scripting.getRegisteredContentScripts({ ids: ["yt-prune"] });
    if (paused && registered.length) await chrome.scripting.unregisterContentScripts({ ids: ["yt-prune"] });
    if (!paused && !registered.length) {
      await chrome.scripting.registerContentScripts([{
        id: "yt-prune", js: ["yt-prune.js"], matches: ["https://www.youtube.com/*", "https://m.youtube.com/*"],
        runAt: "document_start", world: "MAIN", allFrames: false, persistAcrossSessions: true
      }]);
    }
  } catch (error) {
    console.warn("[Vetoly] YouTube filter not registered:", error);
  }
}

const siteOf = url => {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? parsed.hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
};

async function isSitePaused(url) {
  const { pausedSites = [] } = await chrome.storage.local.get({ pausedSites: [] });
  const host = siteOf(url);
  return Boolean(host) && pausedSites.some(site => host === site || host.endsWith(`.${site}`));
}

async function setSitePaused(url, paused) {
  const site = siteOf(url);
  if (!site) throw new Error("This page cannot be paused");
  return runExclusive(async () => {
    const { pausedSites = [] } = await chrome.storage.local.get({ pausedSites: [] });
    // Resuming also removes a paused parent domain that covers this host.
    const sites = pausedSites.filter(item => item !== site && !(!paused && site.endsWith(`.${item}`)));
    if (paused) sites.push(site);
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: PAUSE_RULE_IDS,
      addRules: sites.length ? [
        { id: 1, priority: 1000, action: { type: "allowAllRequests" },
          condition: { requestDomains: sites, resourceTypes: ["main_frame"] } },
        // Requests and pop-ups started by a paused site.
        { id: 2, priority: 1000, action: { type: "allow" },
          condition: { initiatorDomains: sites, resourceTypes: ALL_RESOURCE_TYPES } }
      ] : []
    });
    await chrome.storage.local.set({ pausedSites: sites });
    await syncYoutubePrune();
    return { success: true };
  });
}

// Large feeds live in the Cache API: in storage.local every change would be sent to every tab.
const FEED_CACHE = "vetoly-feeds";
// Cache keys must be http(s) URLs; this host is never contacted.
const FEED_BASE = "https://feeds.vetoly.invalid/";
async function loadFeed(name) {
  const cache = await caches.open(FEED_CACHE);
  const hit = await cache.match(`${FEED_BASE}${name}`);
  return hit ? hit.json() : [];
}

async function saveFeed(name, data) {
  const cache = await caches.open(FEED_CACHE);
  await cache.put(`${FEED_BASE}${name}`, new Response(JSON.stringify(data)));
}

let cosmeticIndexPromise;
async function buildCosmeticIndex() {
  let rules = await loadFeed("cosmetic");
  if (!rules.length) rules = await (await fetch(chrome.runtime.getURL("cosmetic-rules.json"))).json();
  const generic = [], byDomain = new Map();
  for (const rule of rules) {
    if (!rule.domains.length) generic.push(rule);
    for (const raw of rule.domains) {
      const domain = raw.toLowerCase().replace(/^\*\./, "");
      if (!byDomain.has(domain)) byDomain.set(domain, []);
      byDomain.get(domain).push(rule);
    }
  }
  return { generic, byDomain };
}

// Each frame receives only the generic rules and the rules for its own host.
async function cosmeticRulesFor(url) {
  cosmeticIndexPromise ||= buildCosmeticIndex().catch(error => {
    cosmeticIndexPromise = undefined;
    throw error;
  });
  const { generic, byDomain } = await cosmeticIndexPromise;
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* no host */ }
  const matches = new Set(generic);
  const parts = host.split(".");
  for (let i = 0; i < parts.length; i++) {
    for (const rule of byDomain.get(parts.slice(i).join(".")) || []) matches.add(rule);
  }
  return [...matches];
}

async function configureActionCount(enabled) {
  if (typeof chrome.declarativeNetRequest.setExtensionActionOptions !== "function") return;
  await chrome.declarativeNetRequest.setExtensionActionOptions({
    displayActionCountAsBadgeText: enabled
  });
}

async function getPackagedBlockRuleIds() {
  if (!packagedBlockRuleIdsPromise) {
    packagedBlockRuleIdsPromise = Promise.all(Object.entries(STATIC_RULESET_PATHS).map(async ([rulesetId, path]) => {
      const response = await fetch(chrome.runtime.getURL(path));
      if (!response.ok) throw new Error(`Unable to read ${path}`);
      const rules = await response.json();
      return [rulesetId, new Set(rules.filter(rule => rule.action?.type === "block").map(rule => rule.id))];
    })).then(entries => new Map(entries));
  }
  try {
    return await packagedBlockRuleIdsPromise;
  } catch (error) {
    packagedBlockRuleIdsPromise = undefined;
    throw error;
  }
}

async function getPageBlockedCount() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!Number.isInteger(tab?.id)) return { available: false, count: 0 };

    const [{ enabled, pageCounterResetAt = 0 }, dynamicRules, enabledRulesets, matches, staticBlockIds] = await Promise.all([
      chrome.storage.local.get({ enabled: true, pageCounterResetAt: 0 }),
      chrome.declarativeNetRequest.getDynamicRules(),
      chrome.declarativeNetRequest.getEnabledRulesets(),
      chrome.declarativeNetRequest.getMatchedRules({ tabId: tab.id }),
      getPackagedBlockRuleIds()
    ]);
    if (!enabled) {
      setBadge(0, false, tab.id);
      return { available: true, count: 0 };
    }

    const dynamicBlockIds = new Set(dynamicRules
      .filter(rule => rule.action?.type === "block")
      .map(rule => rule.id));
    const count = (matches.rulesMatchedInfo || []).filter(match => {
      if (match.timeStamp < pageCounterResetAt) return false;
      const { rulesetId, ruleId } = match.rule || {};
      if (rulesetId === "_dynamic") return dynamicBlockIds.has(ruleId);
      return enabledRulesets.includes(rulesetId) && staticBlockIds.get(rulesetId)?.has(ruleId);
    }).length;
    return { available: true, count };
  } catch {
    return { available: false, count: 0 };
  }
}

function normalizeDownloadedRules(rules) {
  const cleanRules = rules.map((rule, index) => ({
    id: DYNAMIC_RULE_ID_OFFSET + index,
    priority: Math.min(rule.priority || 1, 100),
    action: { type: rule.action.type },
    condition: { ...rule.condition }
  }));

  return cleanRules;
}

function validateFeed(feed) {
  if (!Array.isArray(feed) || !feed.length || feed.length > MAX_REMOTE_RULES) {
    throw new Error(`Invalid feed size: ${feed?.length ?? "unknown"}`);
  }
  for (const rule of feed) {
    if (!["block", "allow", "allowAllRequests"].includes(rule?.action?.type) || !["urlFilter", "regexFilter", "requestDomains", "initiatorDomains"].some(key => rule?.condition?.[key])) {
      throw new Error("The file contains a malformed rule");
    }
  }
  return feed;
}

async function fetchDomains() {
  const response = await fetch(RULES_URL, { cache: "no-store", signal: AbortSignal.timeout(25000) });
  if (!response.ok) {
    throw new Error(`GitHub returned HTTP ${response.status}`);
  }
  return validateFeed(await response.json());
}

async function fetchNsfwRules() {
  try {
    const response = await fetch(NSFW_RULES_URL, { cache: "no-store", signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
    return validateFeed(await response.json());
  } catch (remoteError) {
    const response = await fetch(chrome.runtime.getURL("rules-nsfw.json"));
    if (!response.ok) throw remoteError;
    return validateFeed(await response.json());
  }
}

async function fetchCosmeticRules() {
  const response = await fetch(COSMETIC_RULES_URL, { cache: "no-store", signal: AbortSignal.timeout(25000) });
  if (!response.ok) {
    throw new Error(`GitHub cosmetic rules returned HTTP ${response.status}`);
  }
  const rules = await response.json();
  if (!Array.isArray(rules) || rules.length > 400000 || rules.some(rule =>
    !Array.isArray(rule?.domains) || typeof rule.selector !== "string" || !rule.selector)) {
    throw new Error("Invalid cosmetic rules feed");
  }
  return rules;
}

async function replaceDynamicRules(rawRules, nsfwRules = []) {
  const oldRules = await chrome.declarativeNetRequest.getDynamicRules();
  const enabledStaticRulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
  const dynamicNsfwRules = enabledStaticRulesets.includes(NSFW_RULESET_ID) ? [] : nsfwRules;
  const selectedNsfwRules = dynamicNsfwRules.slice(0, MAX_DYNAMIC_NSFW_RULES).map(rule => ({
    ...rule,
    priority: rule.action.type === "block" ? Math.max(rule.priority || 1, 3) : (rule.priority || 1)
  }));
  const generalLimit = MAX_REMOTE_RULES - selectedNsfwRules.length;
  const cleanRules = normalizeDownloadedRules(rawRules.slice(0, generalLimit).concat(selectedNsfwRules));
  if (cleanRules.length > MAX_DYNAMIC_RULES) {
    throw new Error(`Feed exceeds the ${MAX_DYNAMIC_RULES} dynamic rule limit`);
  }

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: oldRules.map(rule => rule.id).filter(id => !PAUSE_RULE_IDS.includes(id)),
    addRules: cleanRules
  });

  const installed = await chrome.declarativeNetRequest.getDynamicRules();
  const ownCount = installed.filter(rule => !PAUSE_RULE_IDS.includes(rule.id)).length;
  if (ownCount !== cleanRules.length) {
    throw new Error(`Chrome installed ${installed.length} of ${cleanRules.length} rules`);
  }
  await chrome.storage.local.set({ dynamicNsfwCount: selectedNsfwRules.length });
  return ownCount;
}

async function updateRules() {
  return runExclusive(async () => {
    try {
      const [networkResult, cosmeticResult, nsfwResult] = await Promise.allSettled([
        fetchDomains(),
        fetchCosmeticRules(),
        fetchNsfwRules()
      ]);
      const [cachedDomains, cachedCosmeticRules, cachedNsfwRules] = await Promise.all(["network", "cosmetic", "nsfw"].map(loadFeed));
      const { enabled } = await chrome.storage.local.get({ enabled: true });
      // If the feed is unreachable, keep the last good copy; packaged rules stay active.
      const remoteRules = networkResult.status === "fulfilled" ? networkResult.value : cachedDomains;
      const activeNsfwRules = nsfwResult.status === "fulfilled"
        ? nsfwResult.value
        : (Array.isArray(cachedNsfwRules) ? cachedNsfwRules : []);
      let count = 0;
      if (enabled) {
        count = await replaceDynamicRules(remoteRules, activeNsfwRules);
      }
      const cosmeticRules = cosmeticResult.status === "fulfilled"
        ? cosmeticResult.value
        : (Array.isArray(cachedCosmeticRules) ? cachedCosmeticRules : []);
      const cosmeticError = cosmeticResult.status === "rejected"
        ? String(cosmeticResult.reason?.message || cosmeticResult.reason)
        : "";
      await saveFeed("network", remoteRules);
      await saveFeed("nsfw", activeNsfwRules);
      if (cosmeticResult.status === "fulfilled") {
        await saveFeed("cosmetic", cosmeticRules);
        cosmeticIndexPromise = undefined;
      }
      await chrome.storage.local.remove(["cachedDomains", "cachedCosmeticRules", "cachedNsfwRules"]);
      await chrome.storage.local.set({
        cosmeticCount: cosmeticRules.length,
        lastUpdated: Date.now(),
        lastError: (networkResult.status === "rejected" ? "Rule feed unavailable; using saved rules" : "") || cosmeticError || (nsfwResult.status === "rejected" ? "NSFW rules feed unavailable; using cached rules" : "")
      });
      console.info(`[Vetoly] Feeds checked: ${remoteRules.length} network; ${cosmeticRules.length} cosmetic; installed: ${count}`);
      return { success: true, count, warning: cosmeticError };
    } catch (error) {
      const message = String(error?.message || error);
      await chrome.storage.local.set({ lastError: message });
      console.error("[Vetoly] Rule update failed:", error);
      return { success: false, error: message };
    }
  });
}

async function getStatus() {
  const data = await chrome.storage.local.get({
    enabled: true,
    lastUpdated: null,
    lastError: "",
    cosmeticCount: 0,
    dynamicNsfwCount: 0
  });
  const dynamicRules = await chrome.declarativeNetRequest.getDynamicRules();
  const staticRulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
  const availableStaticRules = typeof chrome.declarativeNetRequest.getAvailableStaticRuleCount === "function"
    ? await chrome.declarativeNetRequest.getAvailableStaticRuleCount()
    : null;
  return {
    ...data,
    dynamicCount: dynamicRules.filter(rule => !PAUSE_RULE_IDS.includes(rule.id)).length,
    staticEnabled: staticRulesets.includes(RULESET_ID),
    extendedStaticEnabled: staticRulesets.includes(EXTENDED_RULESET_ID),
    nsfwStaticEnabled: staticRulesets.includes(NSFW_RULESET_ID),
    nsfwDynamicEnabled: data.enabled && data.dynamicNsfwCount > 0,
    availableStaticRules
  };
}

function ensureAlarm() {
  chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: UPDATE_INTERVAL_MINUTES });
}

async function enableOptionalRulesetsIfAvailable() {
  if (typeof chrome.declarativeNetRequest.getAvailableStaticRuleCount !== "function") return;
  const enabledRulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
  for (const { id, count } of OPTIONAL_RULESETS) {
    if (enabledRulesets.includes(id)) continue;
    const available = await chrome.declarativeNetRequest.getAvailableStaticRuleCount();
    if (available < count) continue;
    try {
      await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: [id] });
    } catch (error) {
      console.warn(`[Vetoly] Optional ruleset ${id} unavailable:`, error);
    }
  }
}

// Kept for backward compatibility with existing call sites.
async function enableExtendedRulesetIfAvailable() {
  await enableOptionalRulesetsIfAvailable();
}

chrome.runtime.onInstalled.addListener(async () => {
  ensureAlarm();
  // 1.6.9 had a global off switch; pausing is now per site.
  await chrome.storage.local.set({ enabled: true });
  await chrome.action.setBadgeText({ text: "" });
  await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: [RULESET_ID] });
  await applyTrackingPref().catch(() => {});
  void syncYoutubePrune();
  const { enabled } = await chrome.storage.local.get({ enabled: true });
  await configureActionCount(enabled);
  if (!enabled) setBadge(0, false);
  if (!enabled) {
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      disableRulesetIds: [RULESET_ID, EXTENDED_RULESET_ID, NSFW_RULESET_ID]
    });
    const rules = await chrome.declarativeNetRequest.getDynamicRules();
    if (rules.length) {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: rules.map(rule => rule.id)
      });
    }
  }
  else {
    await enableExtendedRulesetIfAvailable();
  }
  void updateRules();
});

chrome.runtime.onStartup.addListener(async () => {
  ensureAlarm();
  const { enabled } = await chrome.storage.local.get({ enabled: true });
  await configureActionCount(enabled);
  if (!enabled) setBadge(0, false);
  void applyTrackingPref().catch(() => {});
  void syncYoutubePrune();
  if (enabled) void enableExtendedRulesetIfAvailable();
  // Always check for fresh rules on every browser launch, not just when the
  // last update is more than 24h stale - the periodic alarm below still
  // covers long-running sessions that never restart the browser.
  void updateRules();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === UPDATE_ALARM) {
    void updateRules();
  }
});

// Pop-up / pop-under tabs: the destination is already blocked at the network level, but the
// empty tab would stay open. Close a tab only when (a) another page opened it and (b) its
// main navigation was blocked by Vetoly, AND (c) it never goes on to load real content.
// Redirect chains often hop through a blocked ad/analytics domain before landing on the
// actual page (this is common on streaming sites), so we wait for a short grace period and
// cancel the close if the same tab successfully commits a later navigation. Tabs you open
// yourself are never touched.
const POPUP_GRACE_MS = 750;
const BLOCKED_POPUP_CANDIDATE_MS = 2500;
const pendingPopupCloses = new Map(); // tabId -> { timeoutId, cancelled }
const popupTargets = new Set();
const blockedPopupCandidates = new Map();

function rememberBlockedPopupCandidate(tabId) {
  const previous = blockedPopupCandidates.get(tabId);
  if (previous !== undefined) clearTimeout(previous);
  const timeoutId = setTimeout(() => blockedPopupCandidates.delete(tabId), BLOCKED_POPUP_CANDIDATE_MS);
  blockedPopupCandidates.set(tabId, timeoutId);
}

function forgetBlockedPopupCandidate(tabId) {
  const timeoutId = blockedPopupCandidates.get(tabId);
  if (timeoutId !== undefined) clearTimeout(timeoutId);
  blockedPopupCandidates.delete(tabId);
}

function cancelPendingPopupClose(tabId) {
  const entry = pendingPopupCloses.get(tabId);
  if (entry) {
    if (entry.timeoutId !== undefined) clearTimeout(entry.timeoutId);
    entry.cancelled = true;
    pendingPopupCloses.delete(tabId);
  }
  popupTargets.delete(tabId);
  forgetBlockedPopupCandidate(tabId);
}

async function scheduleBlockedPopupClose(tabId) {
  if (pendingPopupCloses.has(tabId)) return; // already waiting on an earlier blocked hop
  const entry = { timeoutId: undefined, cancelled: false };
  pendingPopupCloses.set(tabId, entry);
  const { enabled, closeBlockedPopups } = await chrome.storage.local.get({ enabled: true, closeBlockedPopups: true });
  if (entry.cancelled) return;
  if (!enabled || !closeBlockedPopups) {
    pendingPopupCloses.delete(tabId);
    popupTargets.delete(tabId);
    return;
  }
  entry.timeoutId = setTimeout(async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (entry.cancelled) return;
    pendingPopupCloses.delete(tabId);
    const openedByPage = popupTargets.has(tabId) || tab?.openerTabId !== undefined;
    popupTargets.delete(tabId);
    if (tab && openedByPage) {
      forgetBlockedPopupCandidate(tabId);
      await chrome.tabs.remove(tabId).catch(() => {});
    }
  }, POPUP_GRACE_MS);
}

if (chrome.webNavigation?.onCreatedNavigationTarget) {
  chrome.webNavigation.onCreatedNavigationTarget.addListener(details => {
    popupTargets.add(details.tabId);
    if (blockedPopupCandidates.has(details.tabId)) {
      forgetBlockedPopupCandidate(details.tabId);
      void scheduleBlockedPopupClose(details.tabId);
    }
  });
}

if (chrome.webNavigation?.onErrorOccurred) {
  chrome.webNavigation.onErrorOccurred.addListener(details => {
    if (details.frameId === 0 && details.error === "net::ERR_BLOCKED_BY_CLIENT") {
      rememberBlockedPopupCandidate(details.tabId);
      void scheduleBlockedPopupClose(details.tabId);
    }
  });
}

if (chrome.webNavigation?.onCommitted) {
  // A later successful top-level navigation in the same tab means it recovered to real
  // content (e.g. the actual video player, after a blocked redirect hop) - keep it open.
  chrome.webNavigation.onCommitted.addListener(details => {
    if (details.frameId === 0) cancelPendingPopupClose(details.tabId);
  });
}

chrome.tabs?.onRemoved?.addListener(tabId => cancelPendingPopupClose(tabId));

const MAX_CLASSIFY_IMAGE_BYTES = 2 * 1024 * 1024;

async function fetchImageAsDataUrl(url) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) throw new Error("Unsupported URL");
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const type = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!type.startsWith("image/") || type === "image/svg+xml") throw new Error("Not a raster image");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_CLASSIFY_IMAGE_BYTES) throw new Error("Image too large");
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return `data:${type};base64,${btoa(binary)}`;
}

chrome.tabs?.onUpdated?.addListener((tabId, info, tab) => {
  if (info.status !== "loading") return;
  void isSitePaused(tab?.url).then(paused => {
    if (paused) return chrome.action.setBadgeText({ tabId, text: "OFF" });
  }).catch(() => {});
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "getState") {
    void isSitePaused(sender.tab?.url)
      .then(paused => sendResponse({ active: !paused }))
      .catch(() => sendResponse({ active: true }));
    return true;
  }
  if (request.action === "getTracking") {
    void chrome.storage.local.get({ trackingCleaner: true }).then(v => sendResponse({ enabled: v.trackingCleaner }));
    return true;
  }
  if (request.action === "setTracking") {
    void chrome.storage.local.set({ trackingCleaner: request.enabled === true })
      .then(applyTrackingPref).then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: String(error?.message || error) }));
    return true;
  }
  if (request.action === "getSitePaused") {
    void isSitePaused(request.url).then(paused => sendResponse({ paused }));
    return true;
  }
  if (request.action === "setSitePaused") {
    void setSitePaused(request.url, request.paused === true)
      .then(sendResponse)
      .catch(error => sendResponse({ success: false, error: String(error?.message || error) }));
    return true;
  }
  if (request.action === "getStatus") {
    void getStatus().then(sendResponse).catch(error => sendResponse({ error: String(error) }));
    return true;
  }
  if (request.action === "getPageBlockedCount") {
    void getPageBlockedCount().then(sendResponse);
    return true;
  }
  if (request.action === "getCosmeticRules") {
    void cosmeticRulesFor(sender.url)
      .then(sendResponse)
      .catch(() => sendResponse([]));
    return true;
  }
  if (request.action === "updateRules") {
    void updateRules().then(sendResponse);
    return true;
  }
  if (request.action === "loadImageClassifier") {
    // Lazily inject the ML libraries only into frames that actually need them,
    // so pages without candidate images never pay the memory/CPU cost.
    const tabId = sender.tab?.id;
    if (tabId === undefined) { sendResponse({ success: false }); return; }
    chrome.scripting.executeScript({
      target: { tabId, frameIds: [sender.frameId ?? 0] },
      files: ["lib/tf.min.js", "lib/nsfwjs.min.js"]
    }).then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: String(error?.message || error) }));
    return true;
  }
  if (request.action === "fetchImageData") {
    // Content scripts are bound by page CORS; the service worker is not, which
    // lets us read pixels of cross-origin ad images without tainting a canvas.
    void fetchImageAsDataUrl(request.url)
      .then(dataUrl => sendResponse({ success: true, dataUrl }))
      .catch(error => sendResponse({ success: false, error: String(error?.message || error) }));
    return true;
  }
  if (request.action === "resetCount") {
    pendingCount = pendingCount.then(async () => {
      await chrome.storage.local.set({ pageCounterResetAt: Date.now() });
      const [{ enabled }, tabs] = await Promise.all([
        chrome.storage.local.get({ enabled: true }),
        chrome.tabs.query({ active: true, lastFocusedWindow: true })
      ]);
      setBadge(0, enabled);
      if (Number.isInteger(tabs[0]?.id)) setBadge(0, enabled, tabs[0].id);
      return { success: true };
    });
    void pendingCount.then(sendResponse).catch(error => sendResponse({ success: false, error: String(error) }));
    return true;
  }
});

