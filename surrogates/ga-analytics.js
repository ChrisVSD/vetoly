(() => {
  const name = window.GoogleAnalyticsObject || "ga";
  const queue = window[name]?.q || [];
  const tracker = { get() {}, set() {}, send() {} };
  const ga = (...args) => {
    const last = args[args.length - 1];
    const done = typeof last === "function" ? last : last?.hitCallback;
    if (typeof done === "function") setTimeout(() => done(tracker), 0);
  };
  Object.assign(ga, { loaded: true, create: () => tracker, getByName: () => tracker, getAll: () => [tracker], remove() {} });
  window[name] = ga;
  window.gaplugins = window.gaplugins || {};
  window._gaq = { push(item) { if (typeof item === "function") item(); } };
  queue.forEach(args => ga(...args));
})();
