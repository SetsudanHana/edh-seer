/** THE `edh-seer.sim/1` WRITER (unit 4.8a, #1993; spec 2026-11-18 §7). One pure function, `toSimJsonV1(pair, meta)`, turns a `simulatePair` result into the schema's object; the precon build (4.8b) and the report's Worker (4.9) both call it, so a page's JSON and a report's are the same bytes.
 *
 *  No Node import and nothing from instruments or web: it runs in the browser. Key order is fixed by construction (every object is built literally), never by the order of a Map. Every `Arm` field is an integer game count: no per-card map, no per-game array, no `payableShareAt`.
 *
 *  WHAT THE CALLER MUST PASS to `simulatePair`: `payableShareBins: true` (the only option; the other counters are on at their `"histogram"` default). `reportUnhandled` is optional: without it `read.unhandled` and `read.needsOpponents` are empty arrays.
 *  The schema carries `payableShare`, not `castableShare` (owner 2026-12-16, C10): it is the colour-blind share of nonland cards whose mana value fits the mana the board makes. */
import { canonicalDeck, type SimPairResult, type SimJson } from "./entry.js";
import type { DeckCard } from "../types.js";

export const SIM_SCHEMA = "edh-seer.sim/1";
/** `mana.atLeast[T][m]` runs m = 0..MANA_MAX; the last entry counts games with MANA_MAX or more. */
export const MANA_MAX = 16;
/** 5% bins, b = 0..20 (20 = every nonland payable). */
export const SHARE_BINS = 21;

export interface SimMeta {
  /** `simGraph(...).hash` (12 hex): the bytes of every module the sim reaches. The caller computes it. */
  engine: string;
  /** `recordsHash(commanders, library)` (12 hex). */
  records: string;
}

export interface SimUnhandledRow { card: string; clause: number; sentence: string; sentenceCount: number; reason: string; class: string }
export interface SimArmV1 {
  mana: { atLeast: number[][] };
  cardsAvailable: number[][];
  doNothing: { nothingPayable: number[]; onlyHeldPayable: number[]; residual: number[] };
  heldManaUp: { answer: number[]; protection: number[] };
  landsInHand: { lands: number[][]; castable: number[][] };
  payableShare: number[][];
  neverCastable: { perDeck: number[] };
}
export interface SimJsonV1 {
  schema: typeof SIM_SCHEMA; engine: string; records: string; opponents: "inert"; bracket: null; seed: number; trials: number; turns: number;
  read: { unread: string[]; landsByType: string[]; unhandled: SimUnhandledRow[]; needsOpponents: SimUnhandledRow[] };
  arms: { greedy: SimArmV1; holdUp: SimArmV1 };
}

const need = <T>(v: T | undefined, what: string): T => { if (v === undefined) throw new Error(`toSimJsonV1: the result has no ${what}: run the pair with the options it needs (payableShareBins: true)`); return v; };
const int = (n: number, what: string): number => { if (!Number.isInteger(n)) throw new Error(`toSimJsonV1: ${what} is not an integer (${n})`); return n; };
/** The histogram's natural length: trailing zeros dropped (a histogram that sums to `trials` keeps its last non-zero entry). */
const trim = (row: readonly number[], what: string): number[] => { let n = row.length; while (n > 0 && row[n - 1] === 0) n--; return row.slice(0, n).map((v) => int(v, what)); };
const counts = (row: readonly number[], turns: number, what: string): number[] => { if (row.length !== turns) throw new Error(`toSimJsonV1: ${what} has ${row.length} turns, not ${turns}`); return row.map((v) => int(v, what)); };

/** One arm. Everything is a count of games, from the result's own counters; `manaAt` is the one per-game input (a sample per trial, always in the result), tallied here. */
export function armOf(r: SimJson): SimArmV1 {
  const { trials, turns } = r;
  const atLeast: number[][] = [];
  for (let t = 0; t < turns; t++) {
    const col = r.manaAt[t]!;
    if (col.length !== trials) throw new Error(`toSimJsonV1: manaAt[${t}] has ${col.length} samples, not ${trials}`);
    const row = new Array<number>(MANA_MAX + 1).fill(0);
    for (const v of col) { int(v, "manaAt"); for (let m = 0; m <= MANA_MAX; m++) if (v >= m) row[m]!++; }
    atLeast.push(row);
  }
  const dn = need(r.doNothing, "doNothing"), hm = need(r.heldManaUp, "heldManaUp"), li = need(r.landsInHand, "landsInHand"), nc = need(r.neverCastable, "neverCastable");
  const bins = need(r.payableShareBins, "payableShareBins");
  return {
    mana: { atLeast },
    cardsAvailable: need(r.cardsAvailable, "cardsAvailable").map((row) => trim(row, "cardsAvailable")),
    doNothing: { nothingPayable: counts(dn.nothingPayable, turns, "nothingPayable"), onlyHeldPayable: counts(dn.onlyHeldPayable, turns, "onlyHeldPayable"), residual: counts(dn.residual, turns, "residual") },
    heldManaUp: { answer: counts(hm.answer, turns, "heldManaUp.answer"), protection: counts(hm.protection, turns, "heldManaUp.protection") },
    landsInHand: { lands: li.lands.map((row) => trim(row, "landsInHand.lands")), castable: li.castable.map((row) => trim(row, "landsInHand.castable")) },
    payableShare: bins.map((row) => { if (row.length !== SHARE_BINS) throw new Error("toSimJsonV1: a payableShare row is not 21 bins"); return row.map((v) => int(v, "payableShare")); }),
    neverCastable: { perDeck: trim(nc.perDeck, "neverCastable.perDeck") },
  };
}

const rowsOf = (rows: readonly SimUnhandledRow[] | undefined): SimUnhandledRow[] => (rows ?? []).map((u) => ({ card: u.card, clause: u.clause, sentence: u.sentence, sentenceCount: u.sentenceCount, reason: u.reason, class: u.class }));

/** The pair as the `edh-seer.sim/1` object. Throws when the two arms disagree on what was read (the join is per deck, so they cannot), or when a counter is missing. */
export function toSimJsonV1(pair: SimPairResult, meta: SimMeta): SimJsonV1 {
  const g = pair.greedy, h = pair.holdUp;
  const same = (a: unknown, b: unknown, what: string): void => { if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) throw new Error(`toSimJsonV1: the arms disagree on ${what}`); };
  same(g.unhandled, h.unhandled, "unhandled"); same(g.needsOpponents, h.needsOpponents, "needsOpponents"); same(g.unread, h.unread, "unread");
  if (g.trials !== h.trials || g.turns !== h.turns) throw new Error("toSimJsonV1: the arms differ in trials or turns");
  return {
    schema: SIM_SCHEMA, engine: meta.engine, records: meta.records, opponents: "inert", bracket: null, seed: pair.seed, trials: g.trials, turns: g.turns,
    read: { unread: [...(g.unread?.cards ?? [])], landsByType: [...(g.unread?.landsByType ?? [])], unhandled: rowsOf(g.unhandled), needsOpponents: rowsOf(g.needsOpponents) },
    arms: { greedy: armOf(g), holdUp: armOf(h) },
  };
}

// ---- records hash ----------------------------------------------------------------------------------------------------------------------------------

/** Written by a derive or a normalize, never read by the sim (the precon cache key strips the same three). */
const STRIPPED = new Set(["deriveVersion", "normalizeVersion", "schemaVersion"]);
/** JSON with object keys sorted and `STRIPPED` keys left out at any depth. */
export function canonicalRecordsJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) if (!STRIPPED.has(k)) out[k] = walk((v as Record<string, unknown>)[k]);
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 of the UTF-8 bytes of `text`, lowercase hex. Pure (no `crypto`), so the build and the browser Worker compute the same digest. */
export function sha256Hex(text: string): string {
  const msg = new TextEncoder().encode(text);
  const total = ((msg.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(total);
  buf.set(msg); buf[msg.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor(msg.length / 0x20000000), false);
  dv.setUint32(total - 4, (msg.length << 3) >>> 0, false);
  const H = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + 4 * i, false);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!, b = w[i - 2]!;
      w[i] = (w[i - 16]! + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7]! + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H as unknown as number[] as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0]! + a) >>> 0; H[1] = (H[1]! + b) >>> 0; H[2] = (H[2]! + c) >>> 0; H[3] = (H[3]! + d) >>> 0;
    H[4] = (H[4]! + e) >>> 0; H[5] = (H[5]! + f) >>> 0; H[6] = (H[6]! + g) >>> 0; H[7] = (H[7]! + h) >>> 0;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, "0")).join("");
}

/** The `records` field: sha256 (first 12 hex) of the deck's DeckCards as the sim reads them, commanders then library in the sim's canonical order, keys sorted, `deriveVersion` / `normalizeVersion` / `schemaVersion` stripped at any depth. A DERIVE bump that changes no card's content keeps the hash. */
export function recordsHash(commanders: readonly DeckCard[], library: readonly DeckCard[]): string {
  const c = canonicalDeck(commanders, library);
  return sha256Hex(canonicalRecordsJson({ commanders: c.commanders, library: c.library })).slice(0, 12);
}
