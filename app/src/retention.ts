// Che cosa un .score tiene di un file esterno. Di partenza non c'è l'originale intero: restano i frammenti ancora validi e le risorse piccole.
// Tenere anche l'originale è una scelta esplicita, e il peso che aggiunge si dice prima, al byte.
// La funzione riceve byte e non un percorso: non può scrivere il file di partenza, e non restituisce byte, solo che cosa si tiene e quanto pesa.
import type { OpaqueBlock } from "./opaque";

export interface RetentionInput {
  opaque: OpaqueBlock[];
  /** I byte del file esterno com'era all'apertura. */
  source: Uint8Array;
  /** Allegati del file (audio, immagini): nome e dimensione. */
  resources: { name: string; bytes: number }[];
}

export interface RetentionOptions {
  /** Tenere nel .score anche l'originale intero. */
  archiveSource: boolean;
  /** Quanti byte di risorse, in tutto, si possono tenere senza chiedere. */
  maxEmbedBytes: number;
}

export interface Retention {
  /** I blocchi ancora validi, da scrivere; copie, non i blocchi del documento. */
  fragments: OpaqueBlock[];
  /** Quanti blocchi non valgono più: non si scrivono, ma il rapporto li conta. */
  invalidated: number;
  archived: boolean;
  embeddedResources: string[];
  /** Risorse lasciate fuori perché grandi o senza una dimensione: si nominano, non si perdono in silenzio. */
  skippedResources: string[];
  /** Quanto pesa in più il .score: l'originale tenuto e le risorse incluse. */
  extraBytes: number;
}

export function scorePayload(o: RetentionInput, opts: RetentionOptions): Retention {
  const fragments = o.opaque.filter(b => b.valid).map(b => ({ ...b }));
  const embeddedResources: string[] = [], skippedResources: string[] = [];
  let resourceBytes = 0;
  for (const r of o.resources) {
    const fits = Number.isFinite(r.bytes) && r.bytes >= 0 && resourceBytes + r.bytes <= opts.maxEmbedBytes;
    if (fits) { embeddedResources.push(r.name); resourceBytes += r.bytes; } else skippedResources.push(r.name);
  }
  return { fragments, invalidated: o.opaque.length - fragments.length, archived: opts.archiveSource, embeddedResources, skippedResources, extraBytes: resourceBytes + (opts.archiveSource ? o.source.length : 0) };
}
