// Costruisce l'indice degli artisti che l'app legge senza rete: app/public/artists.json.
// Uso: node scripts/build-artist-index.mjs [ingresso.tsv] [uscita.json]
// Ogni riga dell'ingresso è `nome<TAB>genere;genere`. Senza argomenti usa scripts/artists-seed.tsv, una lista curata a mano
// di nomi e generi (fatti, non opere). Per un indice più grande si prepara lo stesso formato da un dump con licenza aperta
// (per esempio i metadati MusicBrainz, CC0) e lo si passa come ingresso: la licenza va scritta in app/public/artists.LICENSE.txt.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const fold = s => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Il testo dell'ingresso come elenco ordinato e senza doppioni (stesso nome, ignorando maiuscole e accenti: i generi si uniscono). */
export function build(text) {
  const byName = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const [name, genres = ""] = line.split("\t");
    const n = name.trim();
    if (!n) continue;
    const key = fold(n), list = genres.split(";").map(g => g.trim()).filter(Boolean);
    const at = byName.get(key);
    if (!at) byName.set(key, { name: n, genres: [...new Set(list)] });
    else for (const g of list) if (!at.genres.includes(g)) at.genres.push(g);
  }
  return [...byName.values()].sort((a, b) => fold(a.name).localeCompare(fold(b.name)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const here = dirname(fileURLToPath(import.meta.url));
  const input = resolve(process.argv[2] ?? resolve(here, "artists-seed.tsv"));
  const output = resolve(process.argv[3] ?? resolve(here, "../app/public/artists.json"));
  const list = build(readFileSync(input, "utf8"));
  writeFileSync(output, JSON.stringify(list) + "\n");
  console.log(`${list.length} artisti in ${output}`);
}
