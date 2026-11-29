/** PURE CORE of the grammar correctness judging sheet (#1856): the stratified draw, the readable ability summaries, the verdict
 *  vocabulary and the bar. No Mongo, no model: the instrument reads a checked-in verdict file and never calls an API.
 *
 *  Coverage (the grammar census) says how much the grammar parses; this says whether the parse is RIGHT. A card where the grammar and
 *  the stored model answer derive differently is not an error by definition: the grammar may be the one that is right, so each card
 *  is judged against the PRINTED TEXT, never as agreement with the model.
 *
 *  THE BAR: correctness = (grammar-right + both-right) / judged, with the 95% Wilson interval; PASS at >= 95% with a lower bound >= 90%.
 *  It reports and never blocks. It is not the pair panel's by-name ratchet and shares nothing with it. */
import type { Ability, SubjectFilter } from "@edh-seer/tagger";
import { sample, seededRng } from "./precision-core.js";
import { wilson } from "./agreement-core.js";

export const VERDICTS = ["grammar-right", "model-right", "both-wrong", "both-right"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** One pre-judgement, keyed by oracle id in the verdict file. `uncertain` marks a verdict the judge is not sure of. */
export interface VerdictEntry { verdict: Verdict; reason: string; uncertain?: boolean }

/** A dispute: an uncertain pre-judgement, or any verdict that says the grammar was not right. The sheet lists these first. */
export const isDispute = (v: VerdictEntry | undefined): boolean => v !== undefined && (v.uncertain === true || v.verdict === "model-right" || v.verdict === "both-wrong");

export const BAR_RATE = 95;
export const BAR_LOWER = 90;

export interface Bar { judged: number; correct: number; rate: number; lower: number; upper: number; pass: boolean }

/** Grammar correctness over the judged cards. Nothing judged is not a pass. */
export function grammarBar(counts: Readonly<Record<Verdict, number>>): Bar {
  const judged = VERDICTS.reduce((n, v) => n + counts[v], 0);
  const correct = counts["grammar-right"] + counts["both-right"];
  const [lower, upper] = wilson(correct, judged);
  const rate = judged === 0 ? 0 : (100 * correct) / judged;
  return { judged, correct, rate, lower, upper, pass: judged > 0 && rate >= BAR_RATE && lower >= BAR_LOWER };
}

export interface Stratum { key: string; size: number; min: number }

/** Slots per stratum, summing to `total` (or to the pool when it is smaller). Every stratum first takes its `min` (capped at its size), then the rest
 *  is shared in proportion to size by largest remainder, ties by key, never past a stratum's size. */
export function allocateSlots(strata: readonly Stratum[], total: number): Map<string, number> {
  const sorted = [...strata].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const slots = new Map(sorted.map((s) => [s.key, Math.min(s.min, s.size)] as const));
  let left = Math.min(total, sorted.reduce((n, s) => n + s.size, 0)) - [...slots.values()].reduce((a, b) => a + b, 0);
  while (left > 0) {
    const room = sorted.filter((s) => slots.get(s.key)! < s.size);
    if (room.length === 0) break;
    const weight = room.reduce((n, s) => n + s.size, 0);
    const shares = room.map((s) => ({ s, exact: (left * s.size) / weight }));
    let given = 0;
    for (const { s, exact } of shares) {
      const add = Math.min(Math.floor(exact), s.size - slots.get(s.key)!);
      slots.set(s.key, slots.get(s.key)! + add);
      given += add;
    }
    left -= given;
    if (given === 0) {
      // Only remainders are left: one slot each, largest fractional part first, ties by key (the order `room` is already in).
      const order = [...shares].sort((a, b) => (b.exact - Math.floor(b.exact)) - (a.exact - Math.floor(a.exact)));
      for (const { s } of order) {
        if (left === 0) break;
        if (slots.get(s.key)! < s.size) { slots.set(s.key, slots.get(s.key)! + 1); left--; }
      }
    }
  }
  return slots;
}

/** FNV-1a, so a stratum's draw depends on its key and the seed only, never on how many strata precede it. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export interface DrawStratum<T> { key: string; items: readonly T[]; min: number }

/** The stratified draw: strata in key order, items in id order, one seeded generator per stratum. The same input gives the same rows in any input order. */
export function drawSample<T>(strata: readonly DrawStratum<T>[], total: number, seed: number, idOf: (t: T) => string): T[] {
  const slots = allocateSlots(strata.map((s) => ({ key: s.key, size: s.items.length, min: s.min })), total);
  const out: T[] = [];
  for (const s of [...strata].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    const items = [...s.items].sort((a, b) => (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0));
    out.push(...sample(items, slots.get(s.key) ?? 0, seededRng((seed ^ hash(s.key)) >>> 0)));
  }
  return out;
}

/** A subject as the fields it sets, in a fixed order: `type=creature control=you self`. Null and absent fields are left out. */
function subjectText(s: SubjectFilter | undefined): string {
  if (!s) return "";
  const parts: string[] = [];
  for (const k of Object.keys(s).sort()) {
    const v = (s as unknown as Record<string, unknown>)[k];
    if (v === undefined || v === null || v === false) continue;
    parts.push(v === true ? k : `${k}=${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
  }
  return parts.join(" ");
}

/** One ability as a line a person can read against the printed text: kind, cost, the trigger, the effect, its amount, what it emits. */
export function summariseAbility(a: Ability): string {
  const bits: string[] = [a.kind];
  if (a.cost !== undefined && a.cost !== "") bits.push(`cost {${a.cost}}`);
  if (a.trigger) bits.push(`when ${a.trigger.verbs.join("/")} [${subjectText(a.trigger.subject)}]`);
  const e = a.effect;
  bits.push(`-> ${e.kind}${a.amount !== undefined ? ` ${a.amount}` : ""}${e.subject ? ` on [${subjectText(e.subject)}]` : ""}`);
  if (a.threshold !== undefined) bits.push(`if ${JSON.stringify(a.threshold)}`);
  if (a.gate !== undefined) bits.push(`gate ${JSON.stringify(a.gate)}`);
  const emits = (a.emits ?? []).map((x) => `${x.verb} [${subjectText(x.subject)}]`);
  if (emits.length > 0) bits.push(`emits ${emits.join("; ")}`);
  return bits.join(" ");
}
