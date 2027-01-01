type Tracker = { track: (name: string) => unknown };
export function observeOffers(umami: Tracker) {
  const selector = 'a[href*="/go/"]';
  const seen = new Set<string>();
  function send(a: Element, kind: "view" | "click") {
    if (!(a instanceof HTMLAnchorElement) || a.origin !== location.origin) return;
    const key = /\/go\/([\w.-]+)\/$/.exec(a.pathname)?.[1];
    if (!key) return;
    const path = location.pathname;
    const tab = new URLSearchParams(location.search).get("kind");
    const entry = /\/guides\//.test(path)
      ? "guide"
      : (a.closest<HTMLElement>("[data-entry]")?.dataset.entry ??
        (/\/models\//.test(path)
          ? "model"
          : /\/calculator\//.test(path)
            ? "calculator"
            : /\/plans\//.test(path)
              ? "plans"
              : /\/(best|vs|scene)\//.test(path)
                ? "guide"
                : tab === "video" || tab === "image" || tab === "plans"
                  ? tab
                  : "home"));
    const event = "offer:" + kind + ":" + entry + ":" + key;
    if (seen.has(event)) return;
    seen.add(event);
    umami.track(event);
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting && e.intersectionRatio >= 0.5) send(e.target, "view");
    },
    { threshold: 0.5 },
  );
  function scan(node: Node, add: boolean) {
    if (!(node instanceof Element)) return;
    const watch = (a: Element) => (add ? io.observe(a) : io.unobserve(a));
    if (node.matches(selector)) watch(node);
    node.querySelectorAll(selector).forEach(watch);
  }
  scan(document.body, true);
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "attributes" && r.target instanceof HTMLAnchorElement) {
        io.unobserve(r.target);
        scan(r.target, true);
      }
      r.removedNodes.forEach((n) => scan(n, false));
      r.addedNodes.forEach((n) => scan(n, true));
    }
  }).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["href"],
  });
  function click(e: MouseEvent) {
    if (e.type === "auxclick" && e.button !== 1) return;
    const a = e.target instanceof Element ? e.target.closest(selector) : null;
    if (a) {
      send(a, "view");
      send(a, "click");
    }
  }
  document.addEventListener("click", click, true);
  document.addEventListener("auxclick", click, true);
}
