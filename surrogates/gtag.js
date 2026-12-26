(() => {
  const layer = window.dataLayer = window.dataLayer || [];
  const run = item => {
    const done = item?.[2]?.event_callback || item?.eventCallback;
    if (typeof done === "function") setTimeout(done, 0);
  };
  layer.forEach(run);
  layer.push = (...items) => { items.forEach(run); return Array.prototype.push.apply(layer, items); };
})();
