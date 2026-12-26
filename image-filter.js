// Vetoly image filter
// Classifies third-party, click-through ad images ON DEVICE (no image ever leaves
// the browser) and hides the ones that are almost certainly explicit.
//
// Performance design (this feature must never slow pages down):
//  1. Top frame only (declared in manifest.json).
//  2. Cheap prefilter: only images that are third-party AND wrapped in a
//     third-party link (the shape of an ad) and reasonably large.
//  3. Only images that are (nearly) in the viewport (IntersectionObserver).
//  4. One image at a time, scheduled in browser idle time, hard cap per page.
//  5. ML libraries are injected lazily by the background worker, only when the
//     first candidate image appears. Pages without candidates pay nothing.
//  6. Any failure disables the feature silently; blocking is never affected.
(() => {
  "use strict";
  if (window.top !== window) return;

  const THRESHOLD = 0.85;          // strict: fewer false positives
  const MIN_WIDTH = 100;
  const MIN_HEIGHT = 60;
  const MAX_CLASSIFICATIONS_PER_PAGE = 40;
  const SLD_HINTS = new Set(["co", "com", "org", "net", "gov", "edu", "ac"]);

  let enabled = true;
  let model = null;
  let modelPromise = null;
  let modelFailed = false;
  let classifiedCount = 0;
  let running = false;
  let intersectionObserver = null;
  let mutationObserver = null;
  const seen = new WeakSet();
  const verdicts = new Map();      // image URL -> true when explicit
  const queue = [];
  const pendingNodes = new Set();
  let scanScheduled = false;

  const idle = () => new Promise(resolve => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 1500 });
    else setTimeout(resolve, 60);
  });

  const send = message => new Promise(resolve => {
    try {
      chrome.runtime.sendMessage(message, response => {
        void chrome.runtime.lastError;
        resolve(response);
      });
    } catch {
      resolve(undefined);
    }
  });

  function siteKey(hostname) {
    const parts = hostname.toLowerCase().split(".");
    if (parts.length <= 2) return hostname.toLowerCase();
    const n = parts.length;
    const useThree = parts[n - 1].length === 2 && SLD_HINTS.has(parts[n - 2]);
    return parts.slice(useThree ? -3 : -2).join(".");
  }

  function isThirdParty(url) {
    try {
      const parsed = new URL(url, location.href);
      if (!/^https?:$/.test(parsed.protocol)) return false;
      return siteKey(parsed.hostname) !== siteKey(location.hostname);
    } catch {
      return false;
    }
  }

  function isCandidate(img) {
    if (seen.has(img)) return false;
    const src = img.currentSrc || img.src;
    if (!src || !isThirdParty(src)) return false;
    const link = img.closest("a[href]");
    if (!link || !isThirdParty(link.href)) return false;
    return img.naturalWidth >= MIN_WIDTH && img.naturalHeight >= MIN_HEIGHT;
  }

  function hide(img) {
    img.style.setProperty("display", "none", "important");
    const link = img.closest("a[href]");
    if (link && !link.textContent.trim() && link.querySelectorAll("img").length === 1) {
      link.style.setProperty("display", "none", "important");
    }
  }

  async function getModel() {
    if (model) return model;
    if (modelFailed) return null;
    if (!modelPromise) {
      modelPromise = (async () => {
        const injected = await send({ action: "loadImageClassifier" });
        const lib = globalThis.nsfwjs;
        const tfLib = globalThis.tf;
        if (!injected?.success || !lib || !tfLib) throw new Error(injected?.error || "classifier libraries missing");
        try { tfLib.enableProdMode(); } catch { /* ignore */ }
        await tfLib.ready();
        return await lib.load(chrome.runtime.getURL("lib/model/"), { size: 224 });
      })().then(loaded => {
        model = loaded;
        return loaded;
      }).catch(error => {
        modelFailed = true;
        console.info("[Vetoly] Image filter unavailable:", error?.message || error);
        return null;
      });
    }
    return modelPromise;
  }

  async function classify(img) {
    const src = img.currentSrc || img.src;
    if (verdicts.has(src)) {
      if (verdicts.get(src)) hide(img);
      return;
    }
    if (classifiedCount >= MAX_CLASSIFICATIONS_PER_PAGE) return;
    const loadedModel = await getModel();
    if (!loadedModel) return;
    const fetched = await send({ action: "fetchImageData", url: src });
    if (!fetched?.success) return;
    const pixels = new Image();
    pixels.src = fetched.dataUrl;
    await pixels.decode();
    const predictions = await loadedModel.classify(pixels, 5);
    classifiedCount += 1;
    const score = predictions
      .filter(p => p.className === "Porn" || p.className === "Hentai")
      .reduce((sum, p) => sum + p.probability, 0);
    const explicit = score >= THRESHOLD;
    verdicts.set(src, explicit);
    if (explicit) hide(img);
  }

  async function pump() {
    if (running) return;
    running = true;
    try {
      while (queue.length && enabled) {
        const img = queue.shift();
        await idle();
        try { await classify(img); } catch { /* one bad image must not stop the rest */ }
      }
    } finally {
      running = false;
    }
  }

  function watch(img) {
    if (!isCandidate(img)) return;
    seen.add(img);
    intersectionObserver?.observe(img);
  }

  function consider(img) {
    if (img.complete && img.naturalWidth > 0) watch(img);
    else img.addEventListener("load", () => watch(img), { once: true });
  }

  function processPending() {
    scanScheduled = false;
    if (!enabled) { pendingNodes.clear(); return; }
    let budget = 300;
    for (const node of pendingNodes) {
      pendingNodes.delete(node);
      if (node.tagName === "IMG") consider(node);
      else node.querySelectorAll?.("img").forEach(consider);
      if (--budget <= 0) break;
    }
    if (pendingNodes.size) scheduleScan();
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    if (typeof requestIdleCallback === "function") requestIdleCallback(processPending, { timeout: 2000 });
    else setTimeout(processPending, 200);
  }

  function start() {
    if (intersectionObserver || !document.body) return;
    intersectionObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        intersectionObserver.unobserve(entry.target);
        queue.push(entry.target);
      }
      void pump();
    }, { rootMargin: "300px" });
    mutationObserver = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1) pendingNodes.add(node);
        }
      }
      if (pendingNodes.size) scheduleScan();
    });
    mutationObserver.observe(document.body, { childList: true, subtree: true });
    pendingNodes.add(document.body);
    scheduleScan();
  }

  function stop() {
    intersectionObserver?.disconnect();
    mutationObserver?.disconnect();
    intersectionObserver = null;
    mutationObserver = null;
    queue.length = 0;
    pendingNodes.clear();
  }

  function apply(value) {
    enabled = value !== false;
    if (enabled) start();
    else stop();
  }

  async function refreshState() {
    const state = await send({ action: "getState" });
    chrome.storage.local.get({ imageFilterEnabled: false, imageFilterConsent: false }, values => {
      apply(Boolean(state?.active && values.imageFilterEnabled && values.imageFilterConsent));
    });
  }

  refreshState();
  chrome.runtime.onMessage.addListener(message => {
    if (message.action === "stateChanged") void refreshState();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.enabled || changes.imageFilterEnabled || changes.imageFilterConsent)) void refreshState();
  });
})();
