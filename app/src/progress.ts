import { h } from "./dialogs";
import { t } from "./i18n";

/** L'indicatore di un lavoro lungo: non blocca nulla, si legge con un lettore di schermo e ha un pulsante per annullare. */
export const progressHtml = (label: string, cancel: string) =>
  `<span class="open-label">${h(label)}</span><button type="button" data-cancel>${h(cancel)}</button>`;

/**
 * Attende `work`. Se dura più di `delay` ms compare l'indicatore con il pulsante Annulla, che chiama `cancel` una volta sola;
 * a lavoro finito, riuscito o no, l'indicatore sparisce. Annullare non interrompe l'attesa: è `work` a finire, di solito con un errore.
 */
export async function withProgress<T>(label: string, work: Promise<T>, cancel: () => void, opts: { delay?: number; host?: HTMLElement } = {}): Promise<T> {
  const host = opts.host ?? (typeof document !== "undefined" ? document.body : null);
  let box: HTMLElement | null = null;
  const timer = setTimeout(() => {
    if (!host) return;
    box = host.ownerDocument.createElement("div");
    box.id = "open-progress";
    box.className = "open-progress";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    box.innerHTML = progressHtml(label, t("open.cancel"));
    const button = box.querySelector("button")!;
    button.addEventListener("click", () => {
      if (button.disabled) return;
      button.disabled = true;
      box!.querySelector(".open-label")!.textContent = t("open.cancelling");
      cancel();
    });
    host.append(box);
  }, opts.delay ?? 250);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
    (box as HTMLElement | null)?.remove();
  }
}
