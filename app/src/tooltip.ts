/** Descrizioni al passaggio del mouse: al posto di quelle del sistema, che nella finestra nativa sono grezze e a volte tagliate.
 *  Ogni `title` viene portato in `data-tip` appena compare nella pagina, così il sistema non ne vede mai uno. */
let tip: HTMLDivElement | null = null, timer = 0, lastShown = 0, from: HTMLElement | null = null;

const split = (s: string) => { const m = /^(.*?)\s*\(([^()]{1,24})\)$/.exec(s); return m ? { label: m[1], key: m[2] } : { label: s, key: "" }; };

function convert(el: Element) {
  const s = el.getAttribute("title");
  if (s === null) return;
  el.removeAttribute("title");
  if (!s) return;
  (el as HTMLElement).dataset.tip = s;
  if (!el.hasAttribute("aria-label") && !el.textContent?.trim()) el.setAttribute("aria-label", s);
}
const sweep = (root: ParentNode) => { if (root instanceof Element && root.hasAttribute("title")) convert(root); root.querySelectorAll("[title]").forEach(convert); };

function hide() { clearTimeout(timer); tip?.remove(); tip = null; from = null; }

function show(el: HTMLElement) {
  const { label, key } = split(el.dataset.tip ?? "");
  tip = document.createElement("div");
  tip.id = "tip"; tip.setAttribute("role", "tooltip");
  const b = document.createElement("span"); b.textContent = label; tip.append(b);
  if (key) { const k = document.createElement("kbd"); k.textContent = key; tip.append(k); }
  document.body.append(tip);
  const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  const below = r.bottom + 8 + h < innerHeight;
  tip.style.left = `${Math.max(6, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 6))}px`;
  tip.style.top = `${below ? r.bottom + 8 : r.top - 8 - h}px`;
  lastShown = Date.now();
}

export function initTooltips() {
  sweep(document);
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === "attributes") convert(m.target as Element);
      else m.addedNodes.forEach(n => { if (n instanceof Element) sweep(n); });
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["title"] });
  document.addEventListener("pointerover", e => {
    const el = (e.target as Element).closest<HTMLElement>("[data-tip]");
    if (el === from) return;
    hide();
    if (!el || (e as PointerEvent).pointerType === "touch") return;
    from = el;
    timer = window.setTimeout(() => from && show(from), Date.now() - lastShown < 400 ? 40 : 450);
  });
  document.addEventListener("pointerout", e => { if (from && !from.contains((e as PointerEvent).relatedTarget as Node | null)) hide(); });
  for (const t of ["pointerdown", "keydown", "wheel", "scroll"]) document.addEventListener(t, hide, true);
}
