// La forma dei pacchetti tra TypeScript e Rust: ciò che `buildPackage` e `buildReply` producono è ciò che il comando Tauri `write_package`
// riceve, e ciò che `read_package` restituisce è ciò che `openProposal` legge. I file in `crates/changes/tests/fixtures` sono prodotti da qui
// (`UPDATE_FIXTURES=1 pnpm test wire` li riscrive) e `crates/changes/tests/wire.rs` li legge: se una forma cambia da una sola parte fallisce una delle due.
// @ts-expect-error type error without @types/node package, as in vite.config.ts
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Song, ensureIds } from "../model";
import { Thread } from "./comments";
import { ScorecPackage, buildPackage } from "./package";
import { buildReply, decide, groupsOf, openProposal } from "./proposals";
import { RevisionLog } from "./revisions";

const DIR = new URL("../../../crates/changes/tests/fixtures/", import.meta.url);
const ada = { name: "Ada", email: "ada@example.org" }, bea = { name: "Bea" };

/** Un brano con identità fisse: il file di prova deve essere lo stesso a ogni esecuzione. */
function fixed(): Song {
  const s = songOf([[[[bt(4, "6/1"), bt(4, "5/2"), bt(4), bt(4)]], [[bt(4, "6/3"), bt(4), bt(4), bt(4)]], [[bt(4, "6/5"), bt(4), bt(4), bt(4)]]]]);
  s.title = "Etude"; s.artist = "Ada"; s.bars[1].section = "Verse"; ensureIds(s);
  s.bars.forEach((b, i) => { b.id = `b${i}`; });
  s.tracks.forEach((t, ti) => {
    t.id = `t${ti}`;
    t.bars.forEach((cell, bi) => cell.forEach((v, vi) => v.forEach((beat, k) => { beat.id = `t${ti}.${bi}.${vi}.${k}`; beat.notes.forEach((n, j) => { n.id = `${beat.id}.n${j}`; }); })));
  });
  return s;
}

function scenario() {
  const a = fixed(), b = structuredClone(a);
  b.tracks[0].bars[0][0][0].notes[0].f = 7; b.tracks[0].bars[2][0][0].notes[0].f = 9;
  const log = new RevisionLog(); log.commit(a, "auto", ada, 1_700_000_000_000);
  const r1 = { ...log.commit(b, "auto", ada, 1_700_000_100_000, 60_000)!, id: "r1", parent: "r0" };
  const thread: Thread = { id: "th1", anchor: { kind: "bar", target: "b0", revision: "r1" }, state: "open", comments: [{ id: "c1", author: ada, at: 1_700_000_200_000, text: "Too high?" }], audit: [{ at: 1_700_000_300_000, author: bea, op: "reopen" }] };
  const pkg = buildPackage(a, [r1], [thread], ada, "doc-1");
  return { a, pkg };
}

function reply(a: Song, pkg: ScorecPackage): ScorecPackage {
  const o = openProposal(pkg, a, "doc-1");
  if (!("proposal" in o)) throw new Error(o.refused);
  const keys = groupsOf(o.proposal).map(g => g.key);
  decide(o.proposal, keys.slice(0, 1), "accepted", "yes"); decide(o.proposal, keys.slice(1), "rejected");
  const r = buildReply(o.proposal, bea);
  return { ...r, reply: { ...r.reply!, to: "p1" } };
}

const text = (x: unknown) => `${JSON.stringify(x, null, 2)}\n`;
function golden(name: string, value: unknown) {
  const url = new URL(name, DIR);
  // @ts-expect-error no @types/node: `process` only exists when the tests run under Node
  if (process.env.UPDATE_FIXTURES) writeFileSync(url, text(value));
  expect(readFileSync(url, "utf8"), `${name} is out of date: UPDATE_FIXTURES=1 pnpm test wire`).toBe(text(value));
}

describe("package wire shape", () => {
  it("the package TypeScript builds is the fixture the Rust side reads", () => {
    golden("ts-package.json", scenario().pkg);
  });
  it("the reply TypeScript builds is the fixture the Rust side reads", () => {
    const { a, pkg } = scenario();
    golden("ts-reply.json", reply(a, pkg));
  });
  it("the fixtures are what a Tauri call would carry: plain JSON that survives a round trip unchanged", () => {
    const { pkg } = scenario();
    expect(JSON.parse(JSON.stringify(pkg))).toEqual(JSON.parse(text(pkg)));
  });
  it("the package opens as a proposal from its own JSON, as after read_package", () => {
    const { a, pkg } = scenario();
    const back = JSON.parse(readFileSync(new URL("ts-package.json", DIR), "utf8")) as ScorecPackage;
    const o = openProposal(back, a, "doc-1"), own = openProposal(pkg, a, "doc-1");
    if (!("proposal" in o) || !("proposal" in own)) throw new Error("refused");
    expect(o.mode).toBe("direct");
    expect(groupsOf(o.proposal).map(g => g.key)).toEqual(groupsOf(own.proposal).map(g => g.key));
  });
});
