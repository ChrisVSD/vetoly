// Runs in the page itself, before YouTube's scripts. It empties the ad lists that YouTube
// sends with each video, so the player has no ad to show. Everything is wrapped in try/catch:
// if YouTube changes its data, this does nothing and the skip logic in youtube-ads.js still applies.
(() => {
  "use strict";
  if (window.__vetolyPrune) return;
  window.__vetolyPrune = true;
  const KEYS = ["adPlacements", "playerAds", "adSlots"];
  const WATCHED = /\/youtubei\/v1\/(player|next|reel\/reel_item_watch|get_watch)/;

  function prune(data) {
    try {
      if (!data || typeof data !== "object") return data;
      for (const target of [data, data.playerResponse, data.response]) {
        if (!target || typeof target !== "object") continue;
        for (const key of KEYS) if (key in target) target[key] = [];
      }
    } catch { /* never break the page */ }
    return data;
  }

  try {
    const parse = JSON.parse;
    JSON.parse = function (text, reviver) {
      return prune(parse.call(this, text, reviver));
    };
  } catch { /* ignore */ }

  try {
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const data = await json.call(this);
      return WATCHED.test(this.url || "") ? prune(data) : data;
    };
  } catch { /* ignore */ }

  try {
    let initial;
    Object.defineProperty(window, "ytInitialPlayerResponse", {
      configurable: true,
      get: () => initial,
      set: value => { initial = prune(value); }
    });
  } catch { /* ignore */ }
})();
