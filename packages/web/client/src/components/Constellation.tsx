import { useEffect, useRef, useState } from "react";
import { displayName, tokenLabel, type EngineCard, type EngineModel, type Repeat } from "../lib/engine-model.js";
import type { OrbitModel, OrbitPartner } from "../lib/orbit-model.js";
import type { OrbitRead } from "@edh-seer/matcher/orbit-data";
import { PopMenu, type MenuItem } from "./card-menu.js";

/** THE DECK AS A MAP YOU WALK (owner, 2026-09-27: "go with constellation", after the orbit lab).
 *
 *  The orbit redrew one ring per card, so every step was a jump cut and nothing said where you had
 *  been ("you are completely losing sight of where have I been"). Here the cards live in ONE world:
 *  a card keeps its place once it has one, the view travels to the card you walk to, its partners
 *  bloom out around it into free space, the cards you walked through stay on the map with a gold
 *  route through them, and the older links stay drawn, faint. Ticks run along each line from the
 *  card that gives to the card that gains; with reduced motion, or paused, arrows carry that.
 *
 *  IMPERATIVE ON PURPOSE. A few dozen cards tween every frame, and routing that through React state
 *  would re-render the whole view sixty times a second. React owns the frame and the panel; this
 *  owns the SVG inside it, and is told what changed: the card in the middle, the trail, and which
 *  card is pointed at or picked. */

/** Partners drawn on the map for the card in the middle; the panel lists every one. A phone draws
 *  fewer, so their names still fit. */
export const MAP_CAP = 14;
export const mapCap = (narrow: boolean) => (narrow ? NARROW : WIDE).cap;
const SPEED: Record<Repeat, number> = { static: 70, triggered: 52, activated: 40, oneshot: 28 };
const RANK: Record<Repeat, number> = { static: 0, triggered: 1, activated: 2, oneshot: 3 };
const GOLD = "#D4A63A";
const NS = "http://www.w3.org/2000/svg";

/** One geometry per width. A phone's map is taller than wide, as the phone is. `aspect` is width
 *  over height and must match the frame's CSS aspect ratio. */
/** `inner` and `minorR`: where the cards past `cap` go when the map draws every partner (the
 *  Glance mockup, 2026-09-27): smaller, unnamed discs on a ring inside the named ones. */
/** `stretch`: how much wider than tall the rings are drawn. A circle in a frame wider than it was
 *  built for leaves bands of nothing either side (see `BROAD`). */
interface Geometry { aspect: number; stretch: number; cap: number; rings: number[]; inner: number[]; step: number; minW: number; focusR: number; visitedR: number; partnerR: number; minorR: number; otherR: number }
const WIDE: Geometry = { aspect: 880 / 720, stretch: 1, cap: MAP_CAP, rings: [230, 300], inner: [150, 188], step: 300, minW: 900, focusR: 58, visitedR: 34, partnerR: 26, minorR: 13, otherR: 18 };
const NARROW: Geometry = { aspect: 20 / 23, stretch: 1, cap: 10, rings: [150, 210], inner: [98, 124], step: 220, minW: 440, focusR: 44, visitedR: 28, partnerR: 24, minorR: 11, otherR: 14 };
/** THE MAP ALONE ACROSS A CHAPTER (designer review, 2026-09-29). With the report rail up, Glance's
 *  theme and key move into the rail and the map has the chapter's whole width -- but a circle is
 *  capped by the screen's HEIGHT, so at 1920 it filled 45% of the row and at 3840 42%, with empty
 *  bands either side. The same height, 16:9, and the rings drawn as ellipses to reach the edges. */
const BROAD: Geometry = { ...WIDE, aspect: 16 / 9, stretch: 1.7, minW: 1310 };
const geometry = (narrow: boolean, broad: boolean) => (narrow ? NARROW : broad ? BROAD : WIDE);

/** A line's width: a stronger pair (weight 0..1, against the strongest drawn) is thicker, and a
 *  lit line thicker still. `null` is a map that knows no strengths (a card page's, built from
 *  partner rows): its lines keep the one width every line had before strength was drawn. */
export const lineWidth = (weight: number | null, bright: number) => (weight === null ? 1.6 : 1.2 + weight * 1.4) + bright * 1.8;

/** The partners the map draws for a card, strongest first, sectors in the report's order. */
export function mapPartners(o: OrbitModel, cap = MAP_CAP): MapPartner[] {
  return o.sectors.flatMap((s) => s.partners.map((p) => ({ p, hue: s.hue })))
    .map((x, i) => ({ ...x, i, rank: Math.min(...x.p.links.map((l) => RANK[l.repeat])) }))
    .sort((a, b) => b.p.strength - a.p.strength || a.rank - b.rank || a.i - b.i)
    .slice(0, cap)
    .sort((a, b) => a.i - b.i)
    .map(({ p, hue }) => ({ p, hue }));
}

/** A partner as the map draws it; a `minor` one is a small unnamed disc (see `Geometry.inner`). */
export interface MapPartner { p: OrbitPartner; hue: string; minor?: boolean }

/** EVERY PARTNER, THE STRONGEST NAMED (Glance mockup, 2026-09-27: all 41 of Inalla's cards around
 *  her, not 14). The `cap` strongest keep their named disc; the rest are small and unnamed, and a
 *  tap or a point still reads them. */
export function allPartners(o: OrbitModel, cap = MAP_CAP): MapPartner[] {
  const named = new Set(mapPartners(o, cap).map(({ p }) => p.card.id));
  return mapPartners(o, Infinity).map((x) => ({ ...x, minor: !named.has(x.p.card.id) }));
}

/** A PHONE DRAWS ONLY THE NAMED PARTNERS (#986). The small unnamed discs of `allPartners` cannot be
 *  told apart at 390px and sat under other cards' names; the cards they stood for stay in the
 *  sector lists below the map. Wide screens get the list untouched. */
export function drawnPartners(list: MapPartner[], narrow: boolean): MapPartner[] {
  return narrow ? list.filter((x) => !x.minor) : list;
}

/** How drawn a placed card is that is neither the middle, walked through, nor a partner now: faint
 *  context on a wide map; on a phone it would be an unnamed disc that still takes taps, so it is
 *  not drawn (its lines go with it, and it takes no taps below 0.05). */
export const idleOpacity = (narrow: boolean) => (narrow ? 0 : 0.35);

export interface LabelBox { x0: number; x1: number; y0: number; y1: number }
export interface LabelSpot { box: LabelBox; x: number; y: number; anchor: "middle" | "start" | "end" }
const boxesHit = (a: LabelBox, b: LabelBox) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/** The places a name may go, in order of preference: below its disc (where it always sat), above,
 *  then to the right, then to the left. `w` is the name's width and `f` its font size. */
export function labelSpots(d: { x: number; y: number; r: number }, w: number, f: number, gap = f * 1.33): LabelSpot[] {
  const at = (x: number, y: number, anchor: LabelSpot["anchor"]): LabelSpot => ({
    x, y, anchor,
    box: { x0: anchor === "middle" ? x - w / 2 : anchor === "start" ? x : x - w, x1: anchor === "middle" ? x + w / 2 : anchor === "start" ? x + w : x, y0: y - f, y1: y + f * 0.25 },
  });
  const side = d.r + f * 0.4, mid = d.y + f * 0.35;
  return [at(d.x, d.y + d.r + gap, "middle"), at(d.x, d.y - d.r - f * 0.5, "middle"), at(d.x + side, mid, "start"), at(d.x - side, mid, "end")];
}

/** The first spot that covers neither a name already placed nor another card's disc; null if none. */
export function placeLabel(spots: LabelSpot[], blockers: LabelBox[]): LabelSpot | null {
  return spots.find((s) => !blockers.some((b) => boxesHit(s.box, b))) ?? null;
}

interface Tween { from: Look; to: Look; t0: number; dur: number; delay: number }
interface Look { x: number; y: number; r: number; o: number; lo: number }
interface Node extends Look {
  id: string; card: EngineCard; g: SVGGElement; hit: SVGCircleElement; halo: SVGCircleElement; rim: SVGCircleElement; pip: SVGCircleElement; pin: SVGPathElement; label: SVGTextElement;
  tw: Tween | null; /** left off a phone's map because no name fits beside it (#986) */ hidden: boolean; glow: number; tglow: number; hue: string; dashed: boolean; homeR: number; minor: boolean;
}
interface Edge {
  a: string; b: string; line: SVGLineElement; t1: SVGLineElement; t2: SVGLineElement; arrow: SVGPathElement;
  o: number; to: number; hue: string; from: string; both: boolean; dashed: boolean; speed: number; bright: number; weight: number | null;
  /** Optional per-line look a caller supplies (see `PartnerLook`); all null/absent leaves the line as it always was. */
  width: number | null; mark: OrbitRead | null; onPlan: boolean | null; glyph: SVGGElement | null; casing: SVGLineElement | null;
}

/** What a caller may say about each partner's line: its stroke width, its read-state glyph, and whether it is on the plan. Every part optional. */
export interface PartnerLook { widthOf?: (partnerId: string) => number; markOf?: (partnerId: string) => OrbitRead; onPlanOf?: (partnerId: string) => boolean }

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const pairKey = (a: string, b: string) => (a < b ? `${a}\u0001${b}` : `${b}\u0001${a}`);
function make<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent?.appendChild(e);
  return e;
}
function shortName(c: EngineCard): string {
  const n = displayName(c);
  const front = n.split(" // ")[0]!;
  const comma = front.indexOf(",");
  return (comma > 0 && front.length > 18 ? front.slice(0, comma) : front) + (c.isToken ? " (token)" : "");
}

/** The engine behind the picture. One per mounted view; it outlives every change of middle card. */
class Sky {
  nodes = new Map<string, Node>();
  edges = new Map<string, Edge>();
  place = new Map<string, { x: number; y: number }>();
  cam = { x: 0, y: 0, w: 900 };
  camTw: { from: { x: number; y: number; w: number }; to: { x: number; y: number; w: number }; t0: number; dur: number } | null = null;
  focus = "";
  visited: string[] = [];
  lit: string | null = null;
  still = false;
  geo: Geometry = WIDE;
  move = 720;
  clock = 0;
  last = 0;
  raf = 0;
  drag = { on: false, moved: false, sx: 0, sy: 0, cx: 0, cy: 0 };
  /** A long press on a touch screen, which has no right button: it opens the same menu. */
  press = { timer: 0, x: 0, y: 0, fired: false };
  added: (id: string) => boolean = () => false;
  look: PartnerLook = {};
  /** Told, once the map has settled, which partners are on it (a phone's map leaves off a card no name fits beside). Absent: never asked. */
  onDrawn: ((ids: string[]) => void) | null = null;
  around = new Set<string>();
  drawnKey = "\u0000";
  /** The on-plan highlight: off-plan lines dim and on-plan lines wear a casing. Only meaningful with `look.onPlanOf`. */
  planOn = false;
  /** A tap on the map's empty space: the view clears its selection (owner, 2026-09-27). */
  blank: () => void = () => {};
  constructor(public svg: SVGSVGElement, public layers: Record<"edges" | "ticks" | "nodes" | "labels" | "route", SVGGElement>,
    public card: (id: string) => EngineCard | undefined, public tap: (id: string) => void, public hover: (id: string | null) => void,
    public menu: (id: string | null, x: number, y: number) => void) {}

  now() { return typeof performance !== "undefined" ? performance.now() : Date.now(); }

  node(id: string): Node | null {
    const had = this.nodes.get(id);
    if (had) return had;
    const card = this.card(id);
    if (!card) return null;
    const g = make("g", { class: "constellation-node", role: "button", tabindex: 0, "aria-label": `${displayName(card)}${card.isToken ? ` ${tokenLabel(card)}` : ""}`, "data-id": id }, this.layers.nodes);
    // A TAP TARGET NEVER UNDER 44px ON SCREEN (persona round 2026-09-27: 31px discs packed together on
    // a phone, "I would not risk tapping one one-handed"). Invisible, and sized every frame from the
    // zoom, so a small disc still takes a thumb.
    const hit = make("circle", { r: 50, fill: "transparent", "pointer-events": "all" }, g);
    const halo = make("circle", { r: 58, fill: "var(--accent)", opacity: 0, filter: "url(#constellation-glow)" }, g);
    make("circle", { r: 50, fill: "var(--surface-secondary)" }, g);
    if (card.art) make("image", { href: card.art, x: -50, y: -50, width: 100, height: 100, "clip-path": "url(#constellation-disc)", preserveAspectRatio: "xMidYMid slice" }, g);
    // A WHOLE CARD, SCALED SO ITS ART PANEL FILLS THE DISC: the panel is about 84% of the card's
    // width and centred a third of the way down.
    else if (card.image) make("image", { href: card.image, x: -70, y: -64, width: 140, height: 195, "clip-path": "url(#constellation-disc-u)", preserveAspectRatio: "xMidYMid meet" }, g);
    const rim = make("circle", { class: "constellation-rim", r: 50, fill: "none", stroke: "var(--muted)", "stroke-width": 4 }, g);
    const pip = make("circle", { r: 9, cx: 36, cy: -36, fill: GOLD, stroke: "var(--background)", "stroke-width": 4, opacity: 0 }, g);
    // New in this run: marked on the disc's other shoulder, as it is "new" across the report.
    const pin = make("path", { d: "M-36,-50 L-24,-38 L-36,-26 L-48,-38 Z", fill: "var(--accent)", stroke: "var(--background)", "stroke-width": 4, opacity: 0 }, g);
    const label = make("text", { class: "constellation-label", "text-anchor": "middle" }, this.layers.labels);
    label.textContent = shortName(card);
    // TWO CARDS, ONE SHORT NAME (persona round, 2026-09-27: "Krenko" beside "Krenko, Mob Boss" on
    // Krenko's page was Krenko, Tin Street Kingpin). Where a short name is taken, both say their
    // whole name.
    for (const other of this.nodes.values()) {
      const before = (c: EngineCard) => displayName(c).split(" // ")[0]!.split(",")[0];
      if (before(other.card) === before(card)) {
        other.label.textContent = displayName(other.card);
        label.textContent = displayName(card);
      }
    }
    g.addEventListener("pointerenter", (e) => { if ((e as PointerEvent).pointerType === "mouse" && !this.drag.on) this.hover(id); });
    g.addEventListener("pointerleave", (e) => { if ((e as PointerEvent).pointerType === "mouse") this.hover(null); });
    g.addEventListener("click", (e) => {
      e.stopPropagation();
      // The lift after a long press is not a tap.
      if (this.press.fired) { this.press.fired = false; return; }
      if (!this.drag.moved) this.tap(id);
    });
    g.addEventListener("contextmenu", (e) => {
      e.preventDefault(); e.stopPropagation();
      // A long press already opened it; the browser's own contextmenu after it would open it twice.
      if (this.press.fired) return;
      const at = this.anchor(e as MouseEvent, g);
      this.hover(null);
      this.menu(id, at.x, at.y);
    });
    g.addEventListener("pointerdown", (e) => {
      if ((e as PointerEvent).pointerType !== "touch") return;
      const pe = e as PointerEvent;
      this.cancelPress();
      this.press = { timer: window.setTimeout(() => { this.press.fired = true; this.menu(id, pe.clientX, pe.clientY); }, 520), x: pe.clientX, y: pe.clientY, fired: false };
    });
    g.addEventListener("pointermove", (e) => { const pe = e as PointerEvent; if (Math.hypot(pe.clientX - this.press.x, pe.clientY - this.press.y) > 10) this.cancelPress(); });
    for (const t of ["pointerup", "pointercancel", "pointerleave"]) g.addEventListener(t, () => this.cancelPress());
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.tap(id); } });
    const n: Node = { id, card, g, hit, halo, rim, pip, pin, label, x: 0, y: 0, r: 0, o: 0, lo: 0, tw: null, hidden: false, glow: 0, tglow: 0, hue: "var(--muted)", dashed: false, homeR: 0, minor: false };
    this.nodes.set(id, n);
    return n;
  }

  cancelPress() { window.clearTimeout(this.press.timer); this.press.timer = 0; }

  /** Where a menu opens: at the pointer, or, from the keyboard's menu key, beside the element. */
  anchor(e: MouseEvent, el: Element) {
    if (e.clientX || e.clientY) return { x: e.clientX, y: e.clientY };
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width * 0.75, y: r.top + r.height * 0.75 };
  }

  edge(a: string, b: string): Edge {
    const k = pairKey(a, b);
    let e = this.edges.get(k);
    if (!e) {
      const line = make("line", { "stroke-linecap": "round" }, this.layers.edges);
      const t1 = make("line", { stroke: "var(--foreground)", "stroke-linecap": "round", "stroke-dasharray": "4 12", "data-testid": "constellation-tick" }, this.layers.ticks);
      const t2 = make("line", { stroke: "var(--foreground)", "stroke-linecap": "round", "stroke-dasharray": "4 12", "data-testid": "constellation-tick" }, this.layers.ticks);
      const arrow = make("path", { d: "M6,0 L-4,-5 L-4,5 Z", "data-testid": "constellation-arrow" }, this.layers.ticks);
      e = { a, b, line, t1, t2, arrow, o: 0, to: 0, hue: "var(--muted)", from: a, both: false, dashed: false, speed: 40, bright: 0, weight: null, width: null, mark: null, onPlan: null, glyph: null, casing: null };
      this.edges.set(k, e);
    }
    return e;
  }

  aim(n: Node, to: Partial<Look>, dur = this.move, delay = 0) {
    const from = { x: n.x, y: n.y, r: n.r, o: n.o, lo: n.lo };
    // Nothing moves when the reader asked for stillness: the card is simply where it goes.
    if (this.still) { Object.assign(n, from, to, { lo: to.lo ?? to.o ?? from.lo }); n.tw = null; return; }
    n.tw = { from, to: { ...from, ...to, lo: to.lo ?? to.o ?? from.lo }, t0: this.now(), dur: Math.max(dur, 1), delay };
  }

  camTo(x: number, y: number, w: number) {
    if (![x, y, w].every(Number.isFinite)) return;
    if (this.still) { this.cam = { x, y, w }; this.camTw = null; return; }
    this.camTw = { from: { ...this.cam }, to: { x, y, w }, t0: this.now(), dur: this.still ? 1 : this.move };
  }

  /** Motion turned off mid-way: everything goes straight to where it was heading. */
  settle() {
    for (const n of this.nodes.values()) if (n.tw) { Object.assign(n, n.tw.to); n.tw = null; }
    if (this.camTw) { this.cam = { ...this.camTw.to }; this.camTw = null; }
    for (const e of this.edges.values()) e.o = e.to;
    this.draw(this.now());
  }

  /** Where a new card goes: the free spot around `here` farthest from every card already placed. */
  freeSpot(here: { x: number; y: number }, rings = this.geo.rings) {
    let best = here, bestD = -1;
    for (let k = 0; k < 36; k++) {
      const a = (k / 36) * Math.PI * 2;
      for (const rr of rings) {
        const pt = { x: here.x + Math.cos(a) * rr * this.geo.stretch, y: here.y + Math.sin(a) * rr };
        let d = Infinity;
        for (const q of this.place.values()) d = Math.min(d, Math.hypot(q.x - pt.x, q.y - pt.y));
        if (d > bestD) { bestD = d; best = pt; }
      }
    }
    return best;
  }

  /** A new card in the middle. Cards already placed keep their place; the view travels. */
  walk(focus: string, prev: string | undefined, partners: MapPartner[], visited: string[]) {
    this.focus = focus;
    this.visited = visited;
    const G = this.geo;
    const from = prev ? this.place.get(prev) : undefined;
    const here = this.place.get(focus) ?? (from ? { x: from.x, y: from.y - G.step } : { x: 0, y: 0 });
    this.place.set(focus, here);
    // A card the route passes through that was never on the map (the shortest way to a card the
    // middle does not work with, #769) takes a free spot by the middle, so the route can bend at it.
    for (const id of visited) if (!this.place.has(id)) this.place.set(id, this.freeSpot(here));
    // The named cards first, on the outer rings; the small ones after, inside them.
    for (const { p } of partners.filter((x) => !x.minor)) if (!this.place.has(p.card.id)) this.place.set(p.card.id, this.freeSpot(here));
    for (const { p } of partners.filter((x) => x.minor)) if (!this.place.has(p.card.id)) this.place.set(p.card.id, this.freeSpot(here, G.inner));
    const seen = new Set(visited), around = new Set(partners.map(({ p }) => p.card.id));
    // A sentinel no list of ids can produce, so a walk to a card with nothing drawn still reports the empty set.
    this.around = around; this.drawnKey = "\u0000";
    const minor = new Set(partners.filter((x) => x.minor).map(({ p }) => p.card.id));
    let fresh = 0;
    for (const [id, pos] of this.place) {
      const n = this.node(id);
      if (!n) continue;
      const isF = id === focus, isV = seen.has(id), isP = around.has(id);
      n.minor = isP && !isF && !isV && minor.has(id);
      n.homeR = isF ? G.focusR : isV ? G.visitedR : n.minor ? G.minorR : isP ? G.partnerR : G.otherR;
      n.tglow = isF ? 0.5 : isV ? 0.18 : 0;
      const on = isF || isV || isP;
      const to = { x: pos.x, y: pos.y, r: n.homeR, o: on ? 1 : idleOpacity(G === NARROW), lo: on && !n.minor ? 1 : 0 };
      if (n.o < 0.05) {
        // New to the map: grow out of the card you walked to, one after another.
        n.x = here.x; n.y = here.y; n.r = 4;
        this.aim(n, to, this.move * 0.8, this.move * 0.3 + fresh++ * 22);
      } else this.aim(n, to);
      if (isF) n.hue = "var(--foreground)";
    }
    for (const { p, hue } of partners) { const n = this.nodes.get(p.card.id); if (n && !seen.has(p.card.id)) { n.hue = hue; n.dashed = p.once; } }
    // A card you put in the middle wears the route's gold from then on.
    for (const id of visited) { const n = this.nodes.get(id); if (n && id !== focus) { n.hue = GOLD; n.dashed = false; } }
    // Links to earlier middles stay drawn, faint: the shape of where you have been.
    for (const e of this.edges.values()) e.to = e.to > 0 ? 0.22 : 0;
    const top = Math.max(0, ...partners.map(({ p }) => p.strength));
    for (const { p, hue } of partners) {
      const e = this.edge(focus, p.card.id);
      e.weight = top > 0 ? p.strength / top : null;
      this.dress(e, p.card.id);
      const rank = p.links.map((l) => l.repeat).sort((x, y) => RANK[x] - RANK[y])[0] ?? "triggered";
      const into = p.links.some((l) => l.to === focus), out = p.links.some((l) => l.from === focus);
      e.to = 1; e.hue = hue; e.dashed = p.once; e.speed = SPEED[rank];
      e.both = into && out; e.from = into && !out ? p.card.id : focus;
      const gives = e.from, gains = gives === focus ? p.card.id : focus;
      for (const el of [e.t1, e.arrow]) { el.setAttribute("data-from", gives); el.setAttribute("data-to", gains); }
      e.t2.setAttribute("data-from", gains); e.t2.setAttribute("data-to", gives);
    }
    this.fit([focus, ...partners.map(({ p }) => p.card.id)], 1.15);
    this.draw(this.now());
  }

  /** The caller's per-line look, if any. With none supplied nothing is created, so the DOM is as it was. */
  dress(e: Edge, partnerId: string) {
    const { widthOf, markOf, onPlanOf } = this.look;
    e.width = widthOf ? widthOf(partnerId) : null;
    e.onPlan = onPlanOf ? onPlanOf(partnerId) : null;
    if (onPlanOf && !e.casing) e.casing = make("line", { "stroke-linecap": "round", stroke: "var(--foreground)", "data-testid": "constellation-casing" }, this.layers.edges);
    if (e.casing) this.layers.edges.insertBefore(e.casing, e.line);
    e.mark = markOf ? markOf(partnerId) : null;
    if (e.mark === null) { e.glyph?.remove(); e.glyph = null; return; }
    if (!e.glyph) e.glyph = make("g", {}, this.layers.ticks);
    e.glyph.setAttribute("data-read", e.mark);
    e.glyph.setAttribute("data-partner", partnerId);
    e.glyph.replaceChildren();
    // Shape, not hue: a filled dot is grammar-read, a hollow ring model-read, a hollow square unread.
    const ink = { stroke: "var(--foreground)", "stroke-width": 2 };
    if (e.mark === "grammar") make("circle", { r: 6, fill: "var(--foreground)", ...ink }, e.glyph);
    else if (e.mark === "model") make("circle", { r: 6, fill: "var(--background)", ...ink }, e.glyph);
    else make("rect", { x: -6, y: -6, width: 12, height: 12, fill: "var(--background)", ...ink }, e.glyph);
  }

  fit(ids: string[], pad = 1.2) {
    const pts = ids.map((i) => this.place.get(i)).filter((p): p is { x: number; y: number } => !!p);
    if (!pts.length) return;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const minX = Math.min(...xs) - 80, maxX = Math.max(...xs) + 80, minY = Math.min(...ys) - 80, maxY = Math.max(...ys) + 100;
    this.camTo((minX + maxX) / 2, (minY + maxY) / 2, Math.max(this.geo.minW, Math.max(maxX - minX, (maxY - minY) * this.geo.aspect) * pad));
  }
  fitPath() { this.fit([...this.visited, this.focus, ...[...this.edges.values()].filter((e) => e.to >= 1).flatMap((e) => [e.a, e.b])], 1.1); }
  zoom(f: number) { this.camTo(this.cam.x, this.cam.y, Math.min(6000, Math.max(this.geo.minW * 0.6, this.cam.w * f))); }

  dead = false;
  start() {
    const loop = (t: number) => { if (this.dead) return; this.draw(t); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  stop() { this.dead = true; cancelAnimationFrame(this.raf); }

  draw(t: number) {
    // A map taken off the page (a remount, a route change) draws nothing: its layers are gone.
    if (this.dead || !this.layers.labels) return;
    const dt = this.last ? Math.min(0.05, (t - this.last) / 1000) : 0;
    this.last = t; this.clock += dt;
    const kf = this.still ? 1 : 1 - Math.exp(-dt * 10);
    if (this.camTw) {
      const p = Math.min(1, (t - this.camTw.t0) / this.camTw.dur), e = ease(p), { from, to } = this.camTw;
      this.cam = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, w: from.w + (to.w - from.w) * e };
      if (p >= 1) this.camTw = null;
    }
    const h = this.cam.w / this.geo.aspect;
    this.svg.setAttribute("viewBox", `${(this.cam.x - this.cam.w / 2).toFixed(1)} ${(this.cam.y - h / 2).toFixed(1)} ${this.cam.w.toFixed(1)} ${h.toFixed(1)}`);
    // Names stay the same size on screen at every zoom.
    const px = this.cam.w / Math.max(1, this.svg.getBoundingClientRect?.().width || 880);
    this.layers.labels.style.fontSize = `${(12 * px).toFixed(2)}px`;
    for (const n of this.nodes.values()) {
      if (n.tw) {
        const w = n.tw, p = Math.min(1, Math.max(0, (t - w.t0 - w.delay) / w.dur)), e = ease(p);
        n.x = w.from.x + (w.to.x - w.from.x) * e; n.y = w.from.y + (w.to.y - w.from.y) * e;
        n.r = w.from.r + (w.to.r - w.from.r) * e; n.o = w.from.o + (w.to.o - w.from.o) * e; n.lo = w.from.lo + (w.to.lo - w.from.lo) * e;
        if (p >= 1) n.tw = null;
      }
      const isF = n.id === this.focus, isLit = this.lit === n.id;
      const target = isLit && !isF ? n.homeR * 1.25 : null;
      if (target !== null && !n.tw) n.r += (target - n.r) * Math.max(kf, 0.3);
      else if (!isLit && !n.tw && Math.abs(n.r - n.homeR) > 0.1) n.r += (n.homeR - n.r) * Math.max(kf, 0.3);
      n.glow += ((isLit ? 0.5 : n.tglow) - n.glow) * Math.max(kf, 0.3);
      const named = n.lo > 0.02 || (n.minor && isLit);
      n.label.style.display = named ? "" : "none";
      n.g.setAttribute("transform", `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)}) scale(${(Math.max(n.r, 0.1) / 50).toFixed(3)})`);
      n.g.setAttribute("opacity", n.o.toFixed(3));
      // 22 screen px of radius, in the disc's own units (it is drawn at r 50, then scaled).
      n.hit.setAttribute("r", Math.max(50, (22 * px) / (Math.max(n.r, 0.1) / 50)).toFixed(1));
      n.hit.setAttribute("pointer-events", n.o > 0.05 ? "all" : "none");
      n.g.setAttribute("aria-pressed", String(isLit));
      n.rim.setAttribute("stroke", n.hue);
      n.rim.setAttribute("stroke-dasharray", n.dashed && !isF ? "10 8" : "none");
      n.rim.setAttribute("stroke-width", isF ? "3" : "5");
      n.halo.setAttribute("fill", isF ? "var(--accent)" : n.hue);
      n.halo.setAttribute("r", String(isF && !this.still ? 60 + 6 * Math.sin(this.clock * 1.4) : 58));
      n.halo.setAttribute("opacity", n.glow.toFixed(3));
      n.pip.setAttribute("opacity", this.visited.includes(n.id) && !isF ? "1" : "0");
      n.pin.setAttribute("opacity", this.added(n.id) ? "1" : "0");
      n.label.setAttribute("class", `constellation-label${isF ? " constellation-label-focus" : ""}`);
      n.label.setAttribute("text-anchor", "middle");
      n.label.setAttribute("x", n.x.toFixed(1));
      n.label.setAttribute("y", (n.y + n.r + (isF ? 24 : 16) * px).toFixed(1));
      n.label.setAttribute("opacity", ((n.minor && isLit ? 1 : n.lo) * n.o).toFixed(3));
    }
    if (this.geo === NARROW) this.cullStrict(px); else this.cull(px);
    for (const e of this.edges.values()) {
      const A = this.nodes.get(e.a), B = this.nodes.get(e.b);
      const on = this.lit !== null && (e.a === this.lit || e.b === this.lit) && (e.a === this.focus || e.b === this.focus);
      e.o += (e.to - e.o) * kf; e.bright += ((on ? 1 : 0) - e.bright) * kf;
      const show = Math.min(e.o, A?.o ?? 0, B?.o ?? 0);
      const vis = show > 0.02 && !!A && !!B && !A.hidden && !B.hidden;
      e.line.style.display = vis ? "" : "none";
      if (e.casing) e.casing.style.display = vis && this.planOn && e.onPlan === true ? "" : "none";
      // A glyph is a third of the way out from the middle card, so only a line that touches it carries one.
      if (e.glyph) e.glyph.style.display = vis && (e.a === this.focus || e.b === this.focus) ? "" : "none";
      e.t1.style.display = vis && !this.still ? "" : "none";
      e.t2.style.display = vis && !this.still && e.both ? "" : "none";
      e.arrow.style.display = vis && this.still ? "" : "none";
      if (!vis || !A || !B) continue;
      const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
      const ax = A.x + ux * (A.r + 3), ay = A.y + uy * (A.r + 3), bx = B.x - ux * (B.r + 3), by = B.y - uy * (B.r + 3);
      const planDim = this.planOn && e.onPlan === false ? idleOpacity(false) : 1;
      const dim = (this.lit && e.bright < 0.3 && e.o > 0.5 ? 0.35 : 1) * planDim;
      e.line.setAttribute("x1", ax.toFixed(1)); e.line.setAttribute("y1", ay.toFixed(1));
      e.line.setAttribute("x2", bx.toFixed(1)); e.line.setAttribute("y2", by.toFixed(1));
      e.line.setAttribute("stroke", e.hue);
      // A caller's width is exactly its step: selection shows by opacity, never by thickness.
      const wide = e.width !== null ? e.width : lineWidth(e.weight, e.bright);
      e.line.setAttribute("stroke-width", wide.toFixed(2));
      if (e.casing) {
        for (const k of ["x1", "y1", "x2", "y2"]) e.casing.setAttribute(k, e.line.getAttribute(k)!);
        e.casing.setAttribute("stroke-width", (wide + 3).toFixed(2));
        e.casing.setAttribute("opacity", (show * 0.8).toFixed(3));
      }
      if (e.glyph) {
        // A third of the way out from the middle card.
        const [sx, sy, tx, ty] = e.b === this.focus ? [bx, by, ax, ay] : [ax, ay, bx, by];
        e.glyph.setAttribute("transform", `translate(${(sx + (tx - sx) / 3).toFixed(1)} ${(sy + (ty - sy) / 3).toFixed(1)}) scale(${px.toFixed(3)})`);
        e.glyph.setAttribute("opacity", (show * dim).toFixed(3));
      }
      e.line.setAttribute("stroke-dasharray", e.dashed ? "6 6" : "none");
      e.line.setAttribute("opacity", (show * 0.8 * dim).toFixed(3));
      const fromA = e.from === e.a;
      if (this.still) {
        // No motion: an arrowhead halfway along says which way the link runs.
        const fwd = fromA ? 1 : -1, mx = (ax + bx) / 2, my = (ay + by) / 2;
        const deg = (Math.atan2(uy * fwd, ux * fwd) * 180) / Math.PI;
        e.arrow.setAttribute("transform", `translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${deg.toFixed(1)})`);
        e.arrow.setAttribute("fill", e.hue);
        e.arrow.setAttribute("opacity", (show * dim).toFixed(3));
        continue;
      }
      const off = (this.clock * e.speed * (1 + e.bright * 0.5)) % 16;
      const nx = -uy * 3, ny = ux * 3;
      const put = (ln: SVGLineElement, forward: boolean, shift: number) => {
        const [x1, y1, x2, y2] = forward ? [ax, ay, bx, by] : [bx, by, ax, ay];
        ln.setAttribute("x1", (x1 + nx * shift).toFixed(1)); ln.setAttribute("y1", (y1 + ny * shift).toFixed(1));
        ln.setAttribute("x2", (x2 + nx * shift).toFixed(1)); ln.setAttribute("y2", (y2 + ny * shift).toFixed(1));
        ln.setAttribute("stroke-dashoffset", (16 - off).toFixed(2));
        ln.setAttribute("stroke-width", (1.4 + e.bright * 1.2).toFixed(2));
        ln.setAttribute("opacity", (show * (0.42 + e.bright * 0.5) * dim).toFixed(3));
      };
      put(e.t1, fromA, e.both ? 1 : 0);
      if (e.both) put(e.t2, !fromA, -1);
    }
    // The route you walked, in gold, through every card you put in the middle.
    const pts = [...this.visited, this.focus].map((id) => this.nodes.get(id)).filter((n): n is Node => !!n);
    this.layers.route.replaceChildren();
    if (pts.length > 1) {
      const points = pts.map((n) => `${n.x.toFixed(1)},${n.y.toFixed(1)}`).join(" ");
      make("polyline", { points, fill: "none", stroke: GOLD, "stroke-width": 7, opacity: 0.2, "stroke-linejoin": "round", filter: "url(#constellation-soft)" }, this.layers.route);
      make("polyline", { points, fill: "none", stroke: GOLD, "stroke-width": 2.2, "stroke-dasharray": "2 7", "stroke-linecap": "round", opacity: 0.9, "data-testid": "constellation-route" }, this.layers.route);
    }
    this.reportDrawn();
  }

  /** The partners on the map, once nothing is still moving; called only when the set changes. */
  reportDrawn() {
    if (!this.onDrawn) return;
    const mine = [...this.around].filter((id) => id !== this.focus).map((id) => this.nodes.get(id));
    if (mine.some((n) => !n || n.tw)) return;
    // The named ones: a partner counts when its name is shown (a wide map drops a name without hiding the disc).
    const ids = mine.filter((n): n is Node => !!n && !n.hidden && n.o > 0.3 && n.label.style.display !== "none").map((n) => n.id).sort();
    const key = ids.join("\u0001");
    if (key === this.drawnKey) return;
    this.drawnKey = key;
    this.onDrawn(ids);
  }

  /** NO NAME PRINTED OVER ANOTHER. Names are placed in order of how much they matter (the middle,
   *  the card pointed at, the cards walked through, then the partners in the map's order); the
   *  first three always show, and a partner's name that would cover a name already placed, or another card's disc, is left off; its card still
   *  has its name on tap and in the panel. */
  cull(px: number) {
    for (const n of this.nodes.values()) if (n.hidden) { n.hidden = false; n.g.style.display = ""; }
    const font = 12 * px;
    const rank = (n: Node) => (n.id === this.focus ? 0 : n.id === this.lit ? 1 : this.visited.includes(n.id) ? 2 : 3);
    const shown = [...this.nodes.values()].filter((n) => n.lo > 0.02 || (n.minor && n.id === this.lit)).sort((a, b) => rank(a) - rank(b));
    type Box = { x0: number; x1: number; y0: number; y1: number };
    const hit = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
    // The small unnamed discs never cost a named card its name.
    const discs = [...this.nodes.values()].filter((n) => n.o > 0.3 && !n.minor).map((n) => ({ id: n.id, x0: n.x - n.r, x1: n.x + n.r, y0: n.y - n.r, y1: n.y + n.r }));
    const kept: Box[] = [];
    for (const n of shown) {
      const f = n.id === this.focus ? font * 1.2 : font;
      const w = (n.label.textContent?.length ?? 0) * f * 0.56;
      const y = Number(n.label.getAttribute("y"));
      const b = { x0: n.x - w / 2, x1: n.x + w / 2, y0: y - f, y1: y + f * 0.25 };
      const ok = rank(n) < 3 || (!kept.some((k) => hit(b, k)) && !discs.some((d) => d.id !== n.id && hit(b, d)));
      n.label.style.display = ok ? "" : "none";
      if (ok) kept.push(b);
    }
  }

  /** A PHONE'S RULE (#986): every drawn card has its name, and no name sits over another card's
   *  disc. The middle, the pointed-at card and the walked-through cards keep their names where they
   *  are; a partner whose disc one of those covers yields. Each other partner's name tries below,
   *  above, then beside its disc; if none is clear, the card is left off the map (its disc and
   *  lines too) -- it is still in the sector list below and on the key. */
  // CEILING: greedy and order-dependent. Blockers include the discs of partners hidden later in the
  // same pass, so it can drop more cards than needed; a name's width is guessed from its character
  // count x 0.56 of the font size, not measured.
  cullStrict(px: number) {
    const font = 12 * px;
    const rank = (n: Node) => (n.id === this.focus ? 0 : n.id === this.lit ? 1 : this.visited.includes(n.id) ? 2 : 3);
    const all = [...this.nodes.values()];
    const named = all.filter((n) => n.lo > 0.02).sort((a, b) => rank(a) - rank(b));
    for (const n of all) n.hidden = false;
    const discOf = (n: Node): LabelBox => ({ x0: n.x - n.r, x1: n.x + n.r, y0: n.y - n.r, y1: n.y + n.r });
    const drawn = (n: Node) => n.o > 0.3 && !n.hidden;
    const spotsOf = (n: Node) => {
      const f = n.id === this.focus ? font * 1.2 : font;
      const w = (n.label.textContent?.length ?? 0) * f * 0.56;
      return labelSpots(n, w, f, Number(n.label.getAttribute("y")) - n.y - n.r);
    };
    const kept: LabelBox[] = [];
    const put = (n: Node, s: LabelSpot | null) => {
      n.label.style.display = s ? "" : "none";
      if (!s) return;
      n.label.setAttribute("text-anchor", s.anchor);
      n.label.setAttribute("x", s.x.toFixed(1));
      n.label.setAttribute("y", s.y.toFixed(1));
      kept.push(s.box);
    };
    for (const n of named.filter((x) => rank(x) < 3)) put(n, spotsOf(n)[0]!);
    // A partner under a name that cannot move yields.
    for (const n of all) if (rank(n) === 3 && n.o > 0.3 && kept.some((k) => boxesHit(k, discOf(n)))) n.hidden = true;
    for (const n of named.filter((x) => rank(x) === 3)) {
      if (n.hidden) { n.label.style.display = "none"; continue; }
      const blockers = [...kept, ...all.filter((o) => o !== n && drawn(o)).map(discOf)];
      const s = placeLabel(spotsOf(n), blockers);
      if (s) put(n, s); else { n.hidden = true; n.label.style.display = "none"; }
    }
    for (const n of all) n.g.style.display = n.hidden ? "none" : "";
  }

  /** Mouse drag pans the map; a touch scrolls the page, as a touch should. */
  bindDrag() {
    const svg = this.svg;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      this.drag = { on: true, moved: false, sx: e.clientX, sy: e.clientY, cx: this.cam.x, cy: this.cam.y };
    };
    const move = (e: PointerEvent) => {
      if (!this.drag.on) return;
      const dx = e.clientX - this.drag.sx, dy = e.clientY - this.drag.sy;
      if (!this.drag.moved && Math.hypot(dx, dy) < 5) return;
      if (!this.drag.moved) { this.drag.moved = true; svg.classList.add("cursor-grabbing"); this.hover(null); }
      const k = this.cam.w / Math.max(1, svg.getBoundingClientRect().width);
      this.camTw = null; this.cam.x = this.drag.cx - dx * k; this.cam.y = this.drag.cy - dy * k;
    };
    const up = () => { if (!this.drag.on) return; this.drag.on = false; svg.classList.remove("cursor-grabbing"); setTimeout(() => { this.drag.moved = false; }, 0); };
    const menu = (e: MouseEvent) => { e.preventDefault(); const at = this.anchor(e, svg); this.menu(null, at.x, at.y); };
    // A card's own click stops here, so this is a tap on empty space; the end of a drag is not.
    const blank = () => { if (!this.drag.moved) this.blank(); };
    svg.addEventListener("click", blank);
    svg.addEventListener("contextmenu", menu);
    svg.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { svg.removeEventListener("click", blank); svg.removeEventListener("contextmenu", menu); svg.removeEventListener("pointerdown", down); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }
}

export type { MenuItem };

/** THE TAPPED NODE STAYS ABOVE THE SHEET (#1003 review). Below `lg` the card panel is a bottom
 *  sheet over the lower 60% of the screen (`60svh`, `index.css` and `card-drawer.tsx`); a node it
 *  covered took the second tap on the sheet's art, so the walk the map rule promises never came. */
function aboveSheet(el: Element | undefined) {
  if (!el || window.innerWidth >= 1024) return;
  const top = window.innerHeight * 0.4;
  const r = el.getBoundingClientRect();
  if (r.bottom > top - 8) window.scrollBy({ top: r.bottom - top + 16 });
}

export function Constellation({ model, orbit, trail, lit, still, narrow, broad = false, onTap, onHover, onBlank, menuFor, isAdded, pick = mapPartners, label, look, planOn = false, onDrawn }: {
  /** Every card the map may draw, by id: a deck's engine model, or the cards a card page names. */
  model: Pick<EngineModel, "cards">; orbit: OrbitModel;
  /** The cards put in the middle before this one, oldest first. */
  trail: readonly string[];
  /** The card pointed at or picked: its lines brighten and the rest dim. */
  lit: string | null;
  /** Reduced motion or paused: nothing runs, arrows carry the direction. */
  still: boolean;
  narrow: boolean;
  /** Wide and short: the map has a chapter's width to itself (`BROAD`). Ignored when `narrow`. */
  broad?: boolean;
  onTap: (id: string) => void;
  /** A tap on the map's empty space. */
  onBlank?: () => void;
  onHover: (id: string | null) => void;
  /** What the menu offers on a card (right click, a long press, or the menu key), or on the map
   *  itself when `id` is null. The map adds its own view lines to the latter. */
  menuFor?: (id: string | null) => MenuItem[];
  /** Cards this run added, marked "new" across the report and here too. */
  isAdded?: (id: string) => boolean;
  /** Which partners the map draws, at most `cap`: the strongest links by default. */
  pick?: (o: OrbitModel, cap: number) => MapPartner[];
  /** The picture's accessible name, when "X and the N cards it works with" is not it. */
  label?: string;
  /** Per-partner line width, read-state glyph and on-plan flag. Absent: the map draws as it always did. */
  look?: PartnerLook;
  /** The on-plan highlight is on: off-plan lines dim, on-plan lines wear a casing. */
  planOn?: boolean;
  /** The partners actually on the map, once it has settled and whenever the set changes. */
  onDrawn?: (ids: string[]) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const layers = useRef<Record<string, SVGGElement | null>>({});
  const sky = useRef<Sky | null>(null);
  const [menu, setMenu] = useState<{ id: string | null; x: number; y: number } | null>(null);
  const handlers = useRef({ onTap, onHover, onBlank, isAdded, onDrawn });
  handlers.current = { onTap, onHover, onBlank, isAdded, onDrawn };
  const lookRef = useRef(look ?? {}); lookRef.current = look ?? {};
  const planOnRef = useRef(planOn); planOnRef.current = planOn;

  useEffect(() => {
    const L = layers.current;
    // THE LAYERS AS THEY ARE NOW, not the ref object React empties on unmount.
    const s = new Sky(svg.current!, { ...L } as Sky["layers"], (id) => model.cards.get(id), (id) => { handlers.current.onTap(id); aboveSheet(s.nodes.get(id)?.g); }, (id) => handlers.current.onHover(id),
      (id, x, y) => setMenu({ id, x, y }));
    s.added = (id) => handlers.current.isAdded?.(id) ?? false;
    s.blank = () => handlers.current.onBlank?.();
    s.look = lookRef.current; s.planOn = planOnRef.current;
    s.onDrawn = handlers.current.onDrawn ? (ids) => handlers.current.onDrawn?.(ids) : null;
    sky.current = s;
    const unbind = s.bindDrag();
    s.start();
    return () => { s.stop(); unbind(); for (const g of Object.values(L)) g?.replaceChildren(); sky.current = null; };
  }, [model]);

  useEffect(() => { const s = sky.current; if (s) { s.geo = geometry(narrow, broad); } }, [narrow, broad]);
  useEffect(() => { const s = sky.current; if (s) { s.still = still; if (still) s.settle(); } }, [still]);

  useEffect(() => {
    const s = sky.current;
    if (!s) return;
    s.look = lookRef.current;
    s.walk(orbit.focus.id, trail.at(-1), drawnPartners(pick(orbit, s.geo.cap), narrow), [...trail]);
    // `orbit` changes with its focus, and `trail` with it; both are read here, once per step.
  }, [orbit, trail, narrow, broad]);

  // A new card in the middle: whatever the menu was about has moved.
  useEffect(() => { setMenu(null); }, [orbit]);
  useEffect(() => { const s = sky.current; if (s) { s.planOn = planOn; s.draw(s.now()); } }, [planOn]);
  useEffect(() => { const s = sky.current; if (s) { s.lit = lit; s.draw(s.now()); } }, [lit]);

  const name = displayName(orbit.focus);
  const items: MenuItem[] = menu === null ? [] : [
    ...(menuFor?.(menu.id) ?? []),
    ...(menu.id === null ? [
      ...(trail.length ? [{ label: "See my path", run: () => sky.current?.fitPath() }] : []),
      { label: `Frame ${displayName(orbit.focus)} and its cards`, run: () => sky.current?.fit([orbit.focus.id, ...drawnPartners(pick(orbit, geometry(narrow, broad).cap), narrow).map(({ p }) => p.card.id)], 1.15) },
    ] : []),
  ];
  const close = (back: boolean) => {
    const id = menu?.id;
    setMenu(null);
    // Focus goes back where the menu came from, so the keyboard does not lose its place.
    if (back && id) (svg.current?.querySelector(`[data-id="${CSS.escape(id)}"]`) as SVGGElement | null)?.focus();
  };
  return (
    <div className="relative">
      {narrow ? <p className="mb-1 text-sm text-(--muted)">Tap a card to read it.</p> : null}
      <svg ref={svg} role="group" aria-label={label ?? `${name} and the ${orbit.direct + orbit.directTokens} cards it works with`}
        viewBox="-450 -368 900 736" className={`block h-auto w-full select-none touch-pan-y ${narrow ? "aspect-[20/23]" : broad ? "aspect-[16/9]" : "aspect-[880/720]"}`}>
        <defs>
          <clipPath id="constellation-disc" clipPathUnits="objectBoundingBox"><circle cx={0.5} cy={0.5} r={0.5} /></clipPath>
          <clipPath id="constellation-disc-u" clipPathUnits="userSpaceOnUse"><circle r={50} /></clipPath>
          <filter id="constellation-glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="9" /></filter>
          <filter id="constellation-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2" /></filter>
        </defs>
        <g ref={(el) => { layers.current.route = el; }} />
        <g ref={(el) => { layers.current.edges = el; }} />
        <g ref={(el) => { layers.current.ticks = el; }} />
        <g ref={(el) => { layers.current.nodes = el; }} />
        <g ref={(el) => { layers.current.labels = el; }} />
      </svg>
      {menu && items.length ? (
        <PopMenu x={menu.x} y={menu.y} title={menu.id ? displayName(model.cards.get(menu.id) ?? orbit.focus) : "The map"} items={items} onClose={close} />
      ) : null}
      <div className="absolute bottom-2 right-2 flex gap-1.5">
        {trail.length ? (
          <button type="button" className="min-h-11 rounded-full border border-(--separator) bg-(--surface) px-3 text-sm hover:border-(--foreground)" onClick={() => sky.current?.fitPath()}>
            See my path
          </button>
        ) : null}
        <button type="button" aria-label="Zoom in" className="min-h-11 min-w-11 rounded-full border border-(--separator) bg-(--surface) text-base hover:border-(--foreground)" onClick={() => sky.current?.zoom(0.75)}>+</button>
        <button type="button" aria-label="Zoom out" className="min-h-11 min-w-11 rounded-full border border-(--separator) bg-(--surface) text-base hover:border-(--foreground)" onClick={() => sky.current?.zoom(1.33)}>−</button>
      </div>
    </div>
  );
}

