// Finestra "Strumento e corde": scelta dello strumento, numero di corde e accordatura.
import * as S from "./state";
import { st } from "./state";
import { Beat, Clef, TRACK_COLORS, Track, fretted, midiOf, newTrack, pitchName } from "./model";
import { h } from "./dialogs";
import { player } from "./player";
import { changeLibrary, library, put, readLibrary, reason } from "./library";

export interface Instrument { id: string; label: string; group: string; kind: Track["kind"]; strings: number[]; clef: Clef }
const G = (id: string, label: string, kind: Track["kind"], strings: number[], group = "Chitarre", clef: Clef = "G8"): Instrument => ({ id, label, group, kind, strings, clef });
export const INSTRUMENTS: Instrument[] = [
  G("electric", "Chitarra elettrica", "electric", [64, 59, 55, 50, 45, 40]),
  G("acoustic", "Chitarra acustica", "acoustic", [64, 59, 55, 50, 45, 40]),
  G("classical", "Chitarra classica", "acoustic", [64, 59, 55, 50, 45, 40]),
  G("bass", "Basso elettrico", "bass", [43, 38, 33, 28], "Bassi", "F8"),
  G("ukulele", "Ukulele", "acoustic", [69, 64, 60, 67], "Altri a corde", "G"),
  G("mandolin", "Mandolino", "acoustic", [76, 69, 62, 55], "Altri a corde", "G"),
  G("banjo", "Banjo", "acoustic", [62, 59, 55, 50, 67], "Altri a corde"),
  G("keys", "Pianoforte", "keys", Array(10).fill(0), "Senza corde", "G"),
  G("drums", "Batteria", "drums", Array(6).fill(0), "Senza corde", "P"),
];
const GROUP_COLOR: Record<string, string> = { Chitarre: TRACK_COLORS[0], Bassi: TRACK_COLORS[2], "Altri a corde": TRACK_COLORS[4], "Senza corde": TRACK_COLORS[3] };
export const instrumentOf = (t: Track) => INSTRUMENTS.find(i => i.id === t.instrument && i.kind === t.kind) ?? INSTRUMENTS.find(i => i.kind === t.kind)!;
const SOUND: Record<Track["kind"], string> = { electric: "chitarra elettrica", acoustic: "chitarra acustica", bass: "basso", keys: "pianoforte", drums: "batteria" };

const PRESETS: Record<"guitar" | "bass", [string, number[]][]> = {
  guitar: [
    ["Standard", [64, 59, 55, 50, 45, 40]], ["Drop Re", [64, 59, 55, 50, 45, 38]], ["Mezzo tono sotto", [63, 58, 54, 49, 44, 39]], ["Drop Do♯", [63, 58, 54, 49, 44, 37]],
    ["Un tono sotto", [62, 57, 53, 48, 43, 38]], ["Drop Do", [62, 57, 53, 48, 43, 36]], ["Due toni sotto", [60, 55, 51, 46, 41, 36]], ["Drop Si", [61, 56, 52, 47, 42, 35]],
    ["DADGAD", [62, 57, 55, 50, 45, 38]], ["Sol aperto", [62, 59, 55, 50, 43, 38]], ["Re aperto", [62, 57, 54, 50, 45, 38]],
    ["Standard", [64, 59, 55, 50, 45, 40, 35]], ["Drop La", [64, 59, 55, 50, 45, 40, 33]], ["Mezzo tono sotto", [63, 58, 54, 49, 44, 39, 34]],
    ["Standard", [64, 59, 55, 50, 45, 40, 35, 30]], ["Drop Mi", [64, 59, 55, 50, 45, 40, 35, 28]], ["Standard", [64, 59, 55, 50, 45, 40, 35, 30, 25]],
  ],
  bass: [
    ["Standard", [43, 38, 33, 28]], ["Drop Re", [43, 38, 33, 26]], ["Mezzo tono sotto", [42, 37, 32, 27]], ["Un tono sotto", [41, 36, 31, 26]], ["Drop Do", [41, 36, 31, 24]],
    ["Standard (Si grave)", [43, 38, 33, 28, 23]], ["Tenore (Do acuto)", [48, 43, 38, 33, 28]], ["Standard", [48, 43, 38, 33, 28, 23]], ["Standard (Fa♯ grave)", [48, 43, 38, 33, 28, 23, 18]], ["Standard (Fa acuto)", [53, 48, 43, 38, 33, 28, 23]],
  ],
};

export const familyOf = (i: Instrument) => (i.group === "Chitarre" ? "guitar" : i.id);
/** Accordature di serie e, in coda, quelle salvate dall'utente per lo stesso strumento. */
export const presetsFor = (i: Instrument): { name: string; strings: number[]; mine: boolean }[] => {
  const f = familyOf(i);
  return [
    ...(f === "guitar" || f === "bass" ? PRESETS[f] : [["Standard", i.strings] as [string, number[]]]).map(([name, strings]) => ({ name, strings, mine: false })),
    ...library.tunings.filter(t => t.family === f).map(t => ({ name: t.name, strings: t.strings, mine: true })),
  ];
};

type Row = { m: number; from: number | null }; // altezza a vuoto e corda di provenienza
type Mode = "pitch" | "frets";
type Pos = { s: number; f: number };

/** Riposiziona le note sulla nuova configurazione. Nulla si perde senza essere contato. */
export function remap(t: Track, to: { kind: Track["kind"]; capo: number }, rows: Row[], mode: Mode) {
  const next = { ...t, kind: to.kind, capo: to.capo, strings: rows.map(r => r.m) } as Track;
  let moved = 0, changed = 0, lost = 0;
  const wasFretted = fretted(t), isFretted = fretted(next), both = wasFretted && isFretted;
  const fit = (beat: Beat): Beat => {
    const N = beat.notes, at: (Pos | undefined)[] = [], owner = new Map<number, number>(), fixed = new Set<number>();
    if (t.kind === "drums" || !isFretted) {
      // senza tasti basta una riga libera per nota
      N.forEach((n, i) => { const s = i < rows.length ? i : -1; if (t.kind === "drums") at[i] = { s: n.s, f: n.f }; else if (s >= 0) at[i] = { s, f: midiOf(t, n) }; });
    } else {
      const home = (n: Beat["notes"][0]) => (both ? rows.findIndex(r => r.from === n.s) : -1);
      N.forEach((n, i) => {
        const s = home(n);
        if (s < 0) return;
        const f = mode === "frets" ? n.f : midiOf(t, n) - rows[s].m - to.capo;
        if (f < 0 || (f > 24 && f !== n.f)) return;
        at[i] = { s, f }; owner.set(s, i);
        if (mode === "frets") fixed.add(s);
      });
      // le altre cercano posto; se serve, una nota già sistemata si sposta per farne
      const seek = (i: number, seen: Set<number>): boolean => {
        const n = N[i], m = midiOf(t, n), near = wasFretted ? n.f : 3;
        for (const p of rows.map((r, s) => ({ s, f: m - r.m - to.capo })).filter(p => p.f >= 0 && p.f <= 24 && !fixed.has(p.s)).sort((a, c) => Math.abs(a.f - near) - Math.abs(c.f - near))) {
          if (seen.has(p.s)) continue;
          seen.add(p.s);
          const o = owner.get(p.s);
          if (o === undefined || seek(o, seen)) { owner.set(p.s, i); at[i] = p; return true; }
        }
        return false;
      };
      N.forEach((_, i) => { if (!at[i]) seek(i, new Set()); });
      N.forEach((n, i) => {
        const p = at[i];
        if (!both || !p) return;
        if (p.s !== home(n)) moved++;
        else if (mode === "frets" ? midiOf(next, p) !== midiOf(t, n) : p.f !== n.f) changed++;
      });
    }
    lost += N.filter((_, i) => !at[i]).length;
    // una nota che non si può suonare resta, con la stessa altezza sulla corda più vicina, e viene segnalata
    const used = new Set<number>(at.flatMap(p => (p ? [p.s] : [])));
    const keep = (n: Beat["notes"][0]): Pos => {
      const m = midiOf(t, n);
      if (!isFretted) return { s: Math.max(0, rows.length - 1), f: m };
      // una corda libera se c'è, altrimenti la più vicina: con più note che corde due note dividono una corda
      let best = -1, worst = Infinity;
      for (const free of [true, false]) {
        rows.forEach((r, s) => { const f = m - r.m - to.capo, miss = f < 0 ? -f : f > 24 ? f - 24 : 0; if ((!free || !used.has(s)) && miss < worst) { worst = miss; best = s; } });
        if (best >= 0) break;
      }
      used.add(best);
      return { s: best, f: m - rows[best].m - to.capo };
    };
    return { ...beat, notes: N.map((n, i) => ({ ...n, ...(at[i] ?? keep(n)) })).sort((a, c) => c.s - a.s) };
  };
  const bars = t.bars.map(b => b.map(v => v.map(beat => (beat.notes.length ? fit(beat) : beat))));
  return { bars, moved, changed, lost };
}

export function trackDialog(index: number | null) {
  const old = index === null ? null : st.song.tracks[index];
  const base = old ?? newTrack("electric", "", st.song.bars.length, TRACK_COLORS[st.song.tracks.length % TRACK_COLORS.length]);
  let ins = instrumentOf(base), name = base.name, color = base.color, capo = base.capo, clef = base.clef, mode: Mode = "pitch", touchedName = !!old;
  let naming: string | null = null, sel = -1, arm = false, error = "", detail = false, held = -1;
  let rows: Row[] = base.strings.map((m, i) => ({ m, from: i }));
  const hasNotes = !!old?.bars.some(b => b.some(v => v.some(x => x.notes.length)));
  const plucked = () => ins.kind !== "keys" && ins.kind !== "drums";
  const d = document.getElementById("dialog") as HTMLDialogElement;
  d.className = "wide trackdlg";

  const result = () => (hasNotes ? remap(old!, { kind: ins.kind, capo: plucked() ? capo : 0 }, rows, mode) : null);
  const exists = () => library.tunings.some(t => t.family === familyOf(ins) && t.name === naming?.trim());
  const draw = () => {
    const focus = (document.activeElement as HTMLElement | null)?.dataset?.k, top = d.querySelector(".tstrings")?.scrollTop ?? 0;
    const groups = [...new Set(INSTRUMENTS.map(i => i.group))];
    const blocked = (i: Instrument) => hasNotes && (i.kind === "drums") !== (old!.kind === "drums");
    const same = rows.map(r => r.m).join(), presets = presetsFor(ins), fits = (p?: { strings: number[] }) => p?.strings.join() === same, cur = fits(presets[sel]) ? sel : presets.findIndex(fits);
    const open = detail, extra = plucked() ? rows.length - ins.strings.length : 0, lay = extra > 0 && extra <= 60 ? layout() : null;
    const tone = (m: number) => `${pitchName(m)}${Math.floor(m / 12) - 1}`;
    const opt = (mine: boolean) => presets.map((p, i) => (p.mine === mine ? `<option value="${i}"${i === cur ? " selected" : ""}>${p.strings.length} corde · ${h(p.name)}</option>` : "")).join("");
    const r = result(), retuned = !!old && plucked() && fretted(old) && (same !== old.strings.join() || capo !== old.capo);
    d.innerHTML = `<h2>${old ? "Impostazioni traccia" : "Nuova traccia: scegli lo strumento"}</h2><div class="tcols">
      <div class="tins">${groups.map(g => `<h3>${g}</h3>${INSTRUMENTS.filter(i => i.group === g).map(i => `<button type="button" data-ins="${i.id}" data-k="ins-${i.id}" aria-pressed="${i === ins}" style="--c:${GROUP_COLOR[i.group]}"${blocked(i) ? ` disabled title="Le note di batteria e quelle intonate non si convertono: crea una nuova traccia"` : ""}><i></i>${i.label}</button>`).join("")}`).join("")}</div>
      <div class="tset">
        <label class="f"><span>Nome</span><input data-k="name" value="${h(name)}" placeholder="${h(ins.label)}"></label>
        <div class="f"><span>Colore</span><div class="colors">${TRACK_COLORS.map(c => `<button type="button" data-col="${c}" data-k="c${c}" style="background:${c}" aria-label="Colore ${c}" aria-pressed="${c === color}"></button>`).join("")}</div></div>
        ${plucked() ? `<div class="f"><span>Corde</span><div class="count"><button type="button" data-cnt="-1" data-k="cm" aria-label="Una corda in meno"${rows.length < 2 ? " disabled" : ""}>−</button><input data-k="count" type="number" min="1" max="999" value="${rows.length}" aria-label="Numero di corde"><button type="button" data-cnt="1" data-k="cp" aria-label="Una corda in più">+</button></div></div>
        ${extra > 0 && extra <= 60 ? `<label class="f"><span>Disposizione</span><select data-k="arrange">${lay ? "" : `<option value="" selected>Personalizzata</option>`}${Array.from({ length: extra + 1 }, (_, below) => extra - below).reverse().map(up => `<option value="${up}"${lay?.above === up ? " selected" : ""}>${[up ? `${up} in più sopra (${up > 1 ? "acute" : "acuta"})` : "", extra - up ? `${extra - up} in più sotto (${extra - up > 1 ? "gravi" : "grave"})` : ""].filter(Boolean).join(", ")}</option>`).join("")}</select></label>` : ""}
        <label class="f"><span>Accordatura</span><select data-k="preset">${cur < 0 ? `<option value="-1" selected>Personalizzata</option>` : ""}${opt(false)}${presets.some(p => p.mine) ? `<optgroup label="Le mie accordature">${opt(true)}</optgroup>` : ""}</select></label>
        <div class="f"><span>Tutte insieme</span><div class="count"><button type="button" data-all="-1" data-k="am" aria-label="Abbassa tutte le corde di un semitono" title="Abbassa tutte di un semitono">−</button><output>${tone(rows[rows.length - 1].m)} – ${tone(rows[0].m)}</output><button type="button" data-all="1" data-k="ap" aria-label="Alza tutte le corde di un semitono" title="Alza tutte di un semitono">+</button></div></div>
        <div class="tsave">${naming === null
          ? `<button type="button" class="link" data-save data-k="save">Salva questa accordatura…</button>${presets[cur]?.mine ? `<button type="button" class="link" data-forget data-k="forget">${arm ? "Confermi? Clicca di nuovo" : `Elimina «${h(presets[cur].name)}»`}</button>` : ""}`
          : `<input data-k="tname" value="${h(naming)}" placeholder="Nome dell'accordatura" aria-label="Nome dell'accordatura"><button type="button" data-keep data-k="keep">${exists() ? "Sostituisci" : "Salva"}</button><button type="button" data-nokeep data-k="nokeep" aria-label="Annulla il salvataggio">✕</button>`}${error ? `<p class="note warn" role="alert">${h(error)}</p>` : ""}</div>
        <button type="button" class="link fold" data-detail data-k="detail" aria-expanded="${open}">${open ? "▾" : "▸"} Modifica corda per corda</button>
        <div class="tstrings"${open ? "" : " hidden"}><button type="button" class="addstr" data-add="top" data-k="at">+ Aggiungi corda acuta</button>${rows.map((x, i) => `<div><b>${i + 1}</b><button type="button" data-tune="${i}" data-d="-1" data-k="t-${i}" aria-label="Corda ${i + 1}, abbassa di un semitono">−</button><span>${pitchName(x.m)}${Math.floor(x.m / 12) - 1}</span><button type="button" data-tune="${i}" data-d="1" data-k="t+${i}" aria-label="Corda ${i + 1}, alza di un semitono">+</button><button type="button" data-del="${i}" data-k="d${i}" aria-label="Rimuovi la corda ${i + 1}" title="Rimuovi"${rows.length < 2 ? " disabled" : ""}>✕</button></div>`).join("")}<button type="button" class="addstr" data-add="bottom" data-k="ab">+ Aggiungi corda grave</button></div>
        <label class="f"><span>Capotasto</span><input data-k="capo" type="number" min="0" max="24" value="${capo}"></label>` : `<p class="note">${ins.kind === "keys" ? "Il pianoforte non ha corde: le note si scrivono sul pentagramma, dalla tastiera o dal piano roll." : "La batteria non ha corde: ogni pezzo ha il suo numero, visibile nei pad e nel piano roll."}</p>`}
        ${ins.kind === "drums" ? "" : `<label class="f"><span>Chiave</span><select data-k="clef">${([["G8", "Violino, ottava sotto"], ["G", "Violino"], ["F8", "Basso, ottava sotto"], ["F", "Basso"]] as [Clef, string][]).map(([v, l]) => `<option value="${v}"${v === clef ? " selected" : ""}>${l}</option>`).join("")}</select></label>`}
        ${retuned && hasNotes ? `<label class="f"><span>Note scritte</span><select data-k="mode"><option value="pitch"${mode === "pitch" ? " selected" : ""}>Mantieni l'altezza, adatta i tasti</option><option value="frets"${mode === "frets" ? " selected" : ""}>Mantieni i tasti, cambia l'altezza</option></select></label>` : ""}
        <p class="note">Suono usato in riproduzione: ${SOUND[ins.kind]}.</p>
        ${r && (r.moved || r.lost || r.changed) ? `<p class="note ${r.lost ? "warn" : ""}" role="status">${[r.changed ? `${r.changed} note cambiano ${mode === "frets" ? "altezza" : "tasto"}` : "", r.moved ? `${r.moved} passano a un'altra corda alla stessa altezza` : "", r.lost ? `${r.lost} restano nel brano ma non sono suonabili su questo strumento, segnate con un tasto fuori misura` : ""].filter(Boolean).join(", ")}.</p>` : ""}
      </div></div><div class="actions">${old ? `<button type="button" class="del" data-remove data-k="remove"${st.song.tracks.length < 2 ? ` disabled title="Un brano ha sempre almeno una traccia"` : ""}>Elimina traccia</button>` : ""}<button type="button" data-x data-k="x">Annulla</button><button type="button" class="primary" data-ok data-k="ok">${old ? "Applica" : `Aggiungi ${ins.label.toLowerCase()}`}</button></div>`;
    const list = d.querySelector(".tstrings");
    if (list) list.scrollTop = top;
    if (focus) d.querySelector<HTMLElement>(`[data-k="${CSS.escape(focus)}"]`)?.focus();
  };
  const clamp = (m: number) => Math.max(0, Math.min(127, m));
  // passo d'accordatura tipico: quarta giusta
  const add = (where: "top" | "bottom") => where === "top" ? rows.unshift({ m: clamp(rows[0].m + 5), from: null }) : rows.push({ m: clamp(rows[rows.length - 1].m - 5), from: null });
  /** Corde in più rispetto allo strumento di base, se l'accordatura è quella tipica (anche spostata tutta insieme). */
  const layout = (): { above: number; below: number } | null => {
    const b = ins.strings, extra = rows.length - b.length;
    // negli strumenti tutti a quarte più disposizioni hanno gli stessi intervalli: vale quella scelta, altrimenti la più vicina al registro normale
    let found = -1, dist = Infinity;
    for (let above = 0; above <= extra; above++) {
      const off = rows[above].m - b[0];
      if (rows.every((r, i) => r.m - off === (i < above ? b[0] + 5 * (above - i) : i < above + b.length ? b[i - above] : b[b.length - 1] - 5 * (i - above - b.length + 1)))) { const n = above === held ? -1 : Math.abs(off); if (n < dist) { dist = n; found = above; } }
    }
    return found < 0 ? null : { above: found, below: extra - found };
  };
  // il basso cresce una sotto e una sopra (Si grave, Do acuto…), gli altri verso il grave
  const resize = (n: number) => {
    const extra = Math.max(0, rows.length - ins.strings.length), bass = ins.kind === "bass";
    let { above, below } = layout() ?? (bass ? { above: extra >> 1, below: extra - (extra >> 1) } : { above: 0, below: extra });
    while (rows.length < n) if (bass && rows.length >= ins.strings.length && above < below) { add("top"); above++; } else { add("bottom"); below++; }
    while (rows.length > Math.max(1, n)) if (above > 0 && (bass ? above >= below : !below)) { rows.shift(); above--; } else { rows.pop(); below--; }
    held = above;
  };
  const arrange = (above: number) => {
    const now = layout();
    held = above;
    if (!now) { const extra = rows.length - ins.strings.length; setStrings(ins.strings); for (let i = 0; i < extra; i++) add(i < above ? "top" : "bottom"); return; }
    for (; now.above < above; now.above++) { rows.pop(); add("top"); }
    for (; now.above > above; now.above--) { rows.shift(); add("bottom"); }
  };
  const shiftAll = (by: number) => { if (rows.every(r => r.m + by >= 0 && r.m + by <= 127)) rows.forEach(r => (r.m += by)); };
  /** Nuova accordatura: ogni corda resta legata a quella che continua, così le note non si spostano senza motivo. */
  const setStrings = (a: number[]) => {
    const o = old && fretted(old) ? old.strings : [];
    held = -1;
    let k = 0, best = 0;
    for (let d = -a.length + 1; d < o.length; d++) { const n = a.filter((m, i) => o[i + d] === m).length; if (n > best || (n === best && Math.abs(d) < Math.abs(k))) { best = n; k = d; } }
    if (best * 2 < Math.min(a.length, o.length)) k = 0;
    rows = a.map((m, i) => ({ m, from: i + k >= 0 && i + k < o.length ? i + k : null }));
  };

  const mine = async (change: () => Promise<void>) => { error = ""; try { await change(); } catch (e) { error = reason(e); } if (d.open) draw(); };
  const keep = () => mine(async () => {
    const name = naming?.trim(), family = familyOf(ins), strings = rows.map(r => r.m);
    if (!name) throw new Error("Scrivi un nome per l'accordatura.");
    await changeLibrary(l => put(l.tunings, { family, name, strings }, t => t.family === family && t.name === name));
    naming = null;
    sel = presetsFor(ins).findIndex(p => p.mine && p.name === name);
  });
  d.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>("button");
    if (!b) return;
    const s = b.dataset;
    if ("save" in s) { naming = ""; draw(); return d.querySelector<HTMLElement>("[data-k=tname]")!.focus(); }
    if ("nokeep" in s) { naming = null; error = ""; return draw(); }
    if ("keep" in s) return void keep();
    if ("forget" in s) {
      if (!arm) { arm = true; return draw(); }
      const p = presetsFor(ins)[+d.querySelector<HTMLSelectElement>("[data-k=preset]")!.value], family = familyOf(ins);
      arm = false;
      return void mine(async () => { await changeLibrary(l => (l.tunings = l.tunings.filter(t => !(t.family === family && t.name === p.name)))); sel = -1; });
    }
    arm = false;
    if ("x" in s) return d.close();
    if ("remove" in s) {
      d.close();
      st.hint = `Traccia «${old!.name}» eliminata: Ctrl+Z per riaverla`;
      return S.edit("Elimina traccia", () => { st.song.tracks.splice(index!, 1); st.cur.track = Math.min(index!, st.song.tracks.length - 1); st.cur.beat = 0; st.anchor = null; });
    }
    if ("ok" in s) { d.close(); return apply(); }
    if (s.ins) {
      const was = ins;
      ins = INSTRUMENTS.find(i => i.id === s.ins)!;
      clef = ins.clef;
      // tra chitarre si conserva l'accordatura già impostata
      if (was.group !== ins.group || ins.group === "Altri a corde" || !plucked()) setStrings(ins.strings);
      if (!plucked()) capo = 0;
      if (!touchedName) name = "";
    }
    if ("detail" in s) detail = !detail;
    if (s.col) color = s.col;
    if (s.cnt) resize(rows.length + +s.cnt);
    if (s.all) shiftAll(+s.all);
    if (s.add) add(s.add as "top" | "bottom");
    if (s.tune) rows[+s.tune].m = clamp(rows[+s.tune].m + +s.d!);
    if (s.del) rows.splice(+s.del, 1);
    draw();
  };
  d.oninput = e => { const el = e.target as HTMLInputElement; if (el.dataset.k === "name") { name = el.value; touchedName = true; } if (el.dataset.k === "tname") { naming = el.value; d.querySelector("[data-keep]")!.textContent = exists() ? "Sostituisci" : "Salva"; } };
  d.onchange = e => {
    const el = e.target as HTMLInputElement, k = el.dataset.k, v = el.value;
    if (k === "name" || k === "tname") return;
    arm = false;
    if (k === "count") resize(Math.max(1, Math.min(999, Math.round(+v) || rows.length)));
    if (k === "arrange" && v) arrange(+v);
    if (k === "capo") capo = Math.max(0, Math.min(24, Math.round(+v) || 0));
    if (k === "clef") clef = v as Clef;
    if (k === "mode") mode = v as Mode;
    if (k === "preset" && +v >= 0) { sel = +v; setStrings(presetsFor(ins)[sel].strings); }
    draw();
  };
  d.onkeydown = e => { if (e.key === "Enter" && (e.target as Element).matches("input")) { e.preventDefault(); if ((e.target as HTMLElement).dataset.k === "tname") return void keep(); (e.target as HTMLElement).blur(); d.querySelector<HTMLElement>("[data-ok]")!.focus(); } };
  d.onclose = () => { d.onclick = d.oninput = d.onchange = d.onkeydown = null; document.getElementById("score-scroll")!.focus({ preventScroll: true }); };

  const apply = () => S.edit(old ? "Impostazioni traccia" : "Aggiungi traccia", () => {
    const r = result(), t = old ?? base;
    if (r) t.bars = r.bars;
    if (ins.kind === "keys") t.show = "staff"; else if (t.kind === "keys") t.show = "both";
    Object.assign(t, { name: name.trim() || ins.label, color, kind: ins.kind, instrument: ins.id, capo: plucked() ? capo : 0, clef: ins.kind === "drums" ? "P" : clef });
    if (ins.kind !== "drums" || !hasNotes) t.strings = rows.map(x => x.m);
    if (!old) { st.song.tracks.push(t); Object.assign(st.cur, { track: st.song.tracks.length - 1, beat: 0, voice: 0 }); }
    st.anchor = null;
    player.mix();
  });
  draw();
  d.showModal();
  void mine(readLibrary);
  d.querySelector<HTMLElement>(`[data-ins="${ins.id}"]`)?.focus();
}
