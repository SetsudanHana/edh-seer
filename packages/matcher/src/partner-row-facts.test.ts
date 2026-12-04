import { expect, test } from "vitest";
import { attachOnPlan, attachPartnerReads } from "./partner-row-facts.js";
import type { PartnerRow } from "./partners-core.js";

const row = (slug: string, extra: Partial<PartnerRow> = {}): PartnerRow => ({ name: slug.toUpperCase(), slug, score: 1, event: "etb", reason: "r", ...extra });
const READS: Record<string, string> = { model: "model-read", unread: "unread", gram: "grammar-read" };
const recordOf = (slug: string) => (READS[slug] ? { read: { state: READS[slug]! } } : undefined);
const rec = () => ({
  partners: [row("model"), row("gram"), row("unread")],
  commanderPartners: [row("model"), row("gram")],
  commanderPartnersBy: { WU: { partners: [row("unread"), row("gram")], pool: {}, rarity: {} } },
  planTags: ["tokens"],
});

test("read state is written on partners, commanderPartners and every commanderPartnersBy list", () => {
  const r = rec();
  attachPartnerReads([r], recordOf);
  expect(r.partners.map((p) => p.read)).toEqual(["model", undefined, "unread"]);
  expect(r.commanderPartners.map((p) => p.read)).toEqual(["model", undefined]);
  expect(r.commanderPartnersBy.WU!.partners.map((p) => p.read)).toEqual(["unread", undefined]);
});

test("a grammar-read partner, and one with no record, carries no read field at all", () => {
  const r = { partners: [row("gram"), row("nobody")] };
  attachPartnerReads([r], recordOf);
  expect("read" in r.partners[0]!).toBe(false);
  expect("read" in r.partners[1]!).toBe(false);
});

const cells: Record<string, string[]> = { MODEL: ["tokens"], GRAM: ["draw"], UNREAD: ["tokens", "draw"] };

test("onPlan is on commander rows whose pair has a tag in planTags, on both commander list kinds, and never on a card page's partners", () => {
  const r = rec();
  attachOnPlan(r, (n) => cells[n]);
  expect(r.commanderPartners.map((p) => p.onPlan)).toEqual([true, undefined]);
  expect(r.commanderPartnersBy.WU!.partners.map((p) => p.onPlan)).toEqual([true, undefined]);
  expect(r.partners.every((p) => !("onPlan" in p))).toBe(true);
});

test("a commander with no planTags, or a row with no matrix cell, gets no onPlan", () => {
  const r = rec();
  delete (r as { planTags?: string[] }).planTags;
  expect(attachOnPlan(r, (n) => cells[n])).toBe(0);
  const s = rec();
  expect(attachOnPlan(s, () => undefined)).toBe(0);
});

test("an old record (rows with neither field) parses and a rebuild clears nothing it should keep", () => {
  const old = JSON.parse(JSON.stringify({ partners: [{ name: "A", slug: "a", score: 1, event: "e", reason: "r" }] })) as { partners: PartnerRow[] };
  expect(old.partners[0]!.read).toBeUndefined();
  expect(old.partners[0]!.onPlan).toBeUndefined();
  attachPartnerReads([old], () => undefined);
  expect(old.partners[0]).toEqual({ name: "A", slug: "a", score: 1, event: "e", reason: "r" });
});
