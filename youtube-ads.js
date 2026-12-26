// Vetoly YouTube ad handler.
// While YouTube is playing an ad (the player gets the "ad-showing" class) this script
// clicks the skip button as soon as it exists and, for ads that cannot be skipped,
// mutes the ad and jumps to its end. Playback settings are restored afterwards.
//
// Cost: one attribute observer on the player, plus a 250 ms check that only runs
// WHILE an ad is showing. Nothing runs during normal playback.
(() => {
  "use strict";

  const SKIP_SELECTORS = [
    ".ytp-skip-ad-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-container button"
  ];
  const OVERLAY_CLOSE_SELECTORS = [
    ".ytp-ad-overlay-close-button",
    ".ytp-suggested-action-badge-expanded-close-button"
  ];

  // Clutter outside the video player only. Anything inside the player or its ad containers
  // (#player-ads, ad slots on the watch page) is left alone: hiding those can stop YouTube
  // from finishing an ad, which leaves the video paused until you press play.
  const CLUTTER_CSS = [
    "#masthead-ad", "ytd-in-feed-ad-layout-renderer", "ytd-display-ad-renderer",
    "ytd-promoted-sparkles-web-renderer", "ytd-promoted-video-renderer", "ytd-banner-promo-renderer",
    "ytd-statement-banner-renderer", "ytd-rich-item-renderer:has(> #content > ytd-ad-slot-renderer)",
    "ytd-search ytd-ad-slot-renderer",
    "ytd-enforcement-message-view-model", "tp-yt-paper-dialog:has(ytd-enforcement-message-view-model)"
  ].join(",\n") + " { display: none !important; }";
  const STYLE_ID = "vetoly-youtube-clutter";

  function setClutterStyle(on) {
    const existing = document.getElementById(STYLE_ID);
    if (!on) { existing?.remove(); return; }
    if (existing) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CLUTTER_CSS;
    (document.head || document.documentElement).append(style);
  }

  // If the "ad blockers" dialog still appears, close it and let the video continue.
  function dismissEnforcement() {
    const message = document.querySelector("ytd-enforcement-message-view-model");
    if (!message) return;
    message.closest("tp-yt-paper-dialog")?.remove();
    document.querySelector("tp-yt-iron-overlay-backdrop")?.remove();
    const video = document.querySelector("video.html5-main-video");
    if (video?.paused && !video.ended) video.play().catch(() => {});
  }
  let enforcementTimer = null;

  let enabled = true;
  let player = null;
  let classObserver = null;
  let adTimer = null;
  let finder = null;
  let saved = null; // playback state to restore once the ad is over
  let startedAd = false; // the paused ad was started once, so it can reach its end

  const isAd = () => Boolean(player && player.classList.contains("ad-showing"));
  const getVideo = () => player?.querySelector("video.html5-main-video, video") ?? null;

  function clickFirst(selectors) {
    for (const selector of selectors) {
      const button = player?.querySelector(selector);
      if (button) {
        button.click();
        return true;
      }
    }
    return false;
  }

  function handleAd() {
    if (!enabled || !isAd()) return;
    clickFirst(OVERLAY_CLOSE_SELECTORS);
    if (clickFirst(SKIP_SELECTORS)) return;
    const video = getVideo();
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    if (!saved) saved = { muted: video.muted, rate: video.playbackRate };
    video.muted = true;
    video.playbackRate = 16;
    if (video.currentTime < video.duration - 0.25) video.currentTime = video.duration;
    // A paused ad never reaches its "ended" event, so YouTube would wait for a click.
    // The ad is muted here, so Chrome allows playing it without a gesture.
    if ((video.paused || video.ended) && !startedAd) {
      startedAd = true;
      video.play().catch(() => {});
    }
  }

  function restore() {
    const video = getVideo();
    const weIntervened = Boolean(saved);
    if (video && saved) {
      video.muted = saved.muted;
      video.playbackRate = saved.rate;
    }
    saved = null;
    startedAd = false;
    // The forced seek that ends unskippable ads quickly can leave the player
    // paused instead of rolling into the main video. Only nudge it back to
    // playing when we were the ones who intervened - never touch a video the
    // user paused themselves.
    if (weIntervened && video?.paused) video.play().catch(() => {});
  }

  function sync() {
    if (player && !player.isConnected) {
      stop();
      if (enabled) start();
      return;
    }
    if (enabled && isAd()) {
      if (!adTimer) adTimer = setInterval(sync, 250);
      handleAd();
      return;
    }
    if (adTimer) {
      clearInterval(adTimer);
      adTimer = null;
    }
    restore();
  }

  function attach(found) {
    player = found;
    classObserver?.disconnect();
    classObserver = new MutationObserver(sync);
    classObserver.observe(player, { attributes: true, attributeFilter: ["class"] });
    sync();
  }

  function findPlayer() {
    const found = document.querySelector("#movie_player");
    if (!found) return;
    clearInterval(finder);
    finder = null;
    attach(found);
  }

  function start() {
    if (player || finder) return;
    finder = setInterval(findPlayer, 1000);
    findPlayer();
  }

  function stop() {
    clearInterval(finder);
    clearInterval(adTimer);
    finder = adTimer = null;
    classObserver?.disconnect();
    classObserver = null;
    restore();
    player = null;
  }

  function apply(value) {
    enabled = value !== false;
    setClutterStyle(enabled);
    if (enabled && !enforcementTimer) enforcementTimer = setInterval(dismissEnforcement, 2000);
    if (!enabled && enforcementTimer) { clearInterval(enforcementTimer); enforcementTimer = null; }
    if (enabled) start();
    else stop();
  }

  function refreshState() {
    chrome.runtime.sendMessage({ action: "getState" }, state => {
      if (!chrome.runtime.lastError && state) apply(state.active);
    });
  }

  refreshState();
  chrome.runtime.onMessage.addListener(message => {
    if (message.action === "stateChanged") refreshState();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.enabled) refreshState();
  });
})();
