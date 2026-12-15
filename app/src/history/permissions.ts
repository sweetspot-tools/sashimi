// Ruoli e modalità di collaborazione (Spec 005, "Whole-composition permissions", "Remote collaboration modes").
// I permessi coprono sempre l'intera composizione: nessun ruolo e nessuna azione cita una sezione, una traccia o una battuta.
// Qui si decide solo che cosa un ruolo può fare; far rispettare la decisione sul server è un'altra cosa, e `enforcementFor` dice quando non si può.
import type { Change } from "./diff";

export const ROLES = ["view", "comment", "edit", "owner"] as const;
export type Role = (typeof ROLES)[number];
export const MODES = ["review-required", "direct"] as const;
export type Mode = (typeof MODES)[number];
export const ACTIONS = ["comment", "propose", "publish-primary", "integrate-proposal", "close-proposal", "moderate"] as const;
export type Action = (typeof ACTIONS)[number];
/** `reviewers` sono le persone che il proprietario ha incaricato di approvare le proposte; chi non può modificare non approva, comunque sia elencato. */
export interface Policy { mode: Mode; reviewers: string[] }

const no = (why: string) => ({ ok: false as const, why });
const yes = { ok: true as const };

/** Che cosa `who` con il ruolo `role` può fare nella modalità scelta. Il proprietario può tutto. */
export function authorize(role: Role, who: string, action: Action, policy: Policy): { ok: true } | { ok: false; why: string } {
  if (role === "owner") return yes;
  if (role === "view") return no("Can view allows reading only.");
  if (action === "moderate") return no("Only the owner moderates the discussion.");
  if (action === "comment") return yes;
  if (role === "comment") return no("Can comment cannot change the music: comments are the only thing this role may add.");
  // da qui il ruolo è "edit"
  switch (action) {
    case "propose": return yes;
    case "publish-primary": return policy.mode === "direct" ? yes : no("In Review required mode editors publish proposals; only the owner or a designated reviewer integrates them.");
    case "integrate-proposal": case "close-proposal":
      return policy.mode === "direct" || policy.reviewers.includes(who) ? yes : no("Only the owner or a designated reviewer decides on proposals in Review required mode.");
  }
}

export interface Enforcement { serverSide: boolean; note?: string }
/** Dove i ruoli sono garantiti dal server e dove solo da questo computer. */
export function enforcementFor(remote: { kind: "guided"; provider: string } | { kind: "arbitrary" }): Enforcement {
  if (remote.kind === "guided") return { serverSide: true };
  return {
    serverSide: false,
    note: "Sashimi applies these roles on this computer only. This remote cannot guarantee that other people respect them unless the server has equivalent protections for the main version and for proposals.",
  };
}

/** Un pacchetto in arrivo rispetta il ruolo di chi lo manda? Chi può solo commentare non fa avanzare lo stato musicale, anche se il pacchetto è valido per il repository. */
export function validateIncoming(pkg: { changes: Change[]; comments: boolean }, role: Role): { ok: boolean; why?: string } {
  if (role === "view") return { ok: false, why: "Can view allows reading only: nothing from this person can be received." };
  if (role === "comment" && pkg.changes.length) return { ok: false, why: "Can comment cannot change the music: the package carries musical changes." };
  return { ok: true };
}
