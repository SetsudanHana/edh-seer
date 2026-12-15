import { describe, expect, test } from "vitest";
import { EV_PUT, EV_QUEUE, EV_RESOLVE, EV_SBA, FX_DRAW_END, FX_DRAW_ENTERS, FX_DRAW_UPKEEP, FX_NONE, OBJ_SPELL, OBJ_TRIGGER, SBA_BOARD, SBA_LIBRARY, newStack, priority, putOnStack, queueTrigger, resetStack, resolveTop, type Stack, type StackHooks } from "./stack.js";

/** THE STACK AND PRIORITY (E5a, commit 1), on synthetic objects: the rules are the subject, no card is. Every event goes to a log: "put:<kind>:<fx>:<src>", "resolve:...", "queue:...", "sba:<bits>". */
function rig(): { s: Stack; log: string[]; h: StackHooks; resolved: string[] } {
  const s = newStack();
  const log: string[] = [];
  const resolved: string[] = [];
  const names = ["put", "resolve", "queue", "sba"];
  s.sink = (ev, kind, fx, src) => { log.push(`${names[ev]}:${ev === EV_SBA ? fx : `${kind}:${fx}:${String(src)}`}`); };
  const h: StackHooks = { trigger: (fx, src) => { resolved.push(`${fx}:${String(src)}`); }, sba: () => {} };
  return { s, log, h, resolved };
}

describe("the stack is last in, first out (CR 405.2, 405.5)", () => {
  test("each object goes on top and the top resolves", () => {
    const { s, log } = rig();
    putOnStack(s, OBJ_SPELL, FX_NONE, "A");
    putOnStack(s, OBJ_TRIGGER, FX_DRAW_ENTERS, "B");
    expect(s.depth).toBe(2);
    resolveTop(s, "B");
    resolveTop(s, "A");
    expect(s.depth).toBe(0);
    expect(log).toEqual(["put:0:0:A", "put:2:1:B", "resolve:2:1:B", "resolve:0:0:A"]);
  });
  test("resolving anything but the top is a defect", () => {
    const { s } = rig();
    putOnStack(s, OBJ_SPELL, FX_NONE, "A");
    putOnStack(s, OBJ_SPELL, FX_NONE, "B");
    expect(() => resolveTop(s, "A")).toThrow(/CR 405.5/);
    expect(() => resolveTop(newStack(), "A")).toThrow(/CR 405.5/);
  });
});

describe("a trigger goes on the stack the next time a player would receive priority (CR 603.3)", () => {
  test("it waits while a spell resolves: queued, it is not on the stack until priority", () => {
    const { s, h, resolved } = rig();
    putOnStack(s, OBJ_SPELL, FX_NONE, "S");
    resolveTop(s, "S");
    // The spell is resolving: its enters draw triggers and waits (CR 603.2).
    queueTrigger(s, FX_DRAW_ENTERS, "S");
    expect(s.depth).toBe(0);
    expect(s.pendN).toBe(1);
    expect(resolved).toEqual([]);
    priority(s, h);
    expect(resolved).toEqual([`${FX_DRAW_ENTERS}:S`]);
    expect(s.depth).toBe(0);
    expect(s.pendN).toBe(0);
  });
  test("a trigger queued by a resolving trigger waits for the priority after it, and resolves then", () => {
    const { s, log } = rig();
    const seen: string[] = [];
    const h: StackHooks = {
      trigger: (fx, src) => {
        seen.push(`${fx}:${String(src)}`);
        if (src === "first") { queueTrigger(s, FX_DRAW_END, "second"); expect(s.depth).toBe(0); }
      },
      sba: () => {},
    };
    queueTrigger(s, FX_DRAW_UPKEEP, "first");
    priority(s, h);
    expect(seen).toEqual([`${FX_DRAW_UPKEEP}:first`, `${FX_DRAW_END}:second`]);
    expect(log.filter((e) => e.startsWith("put:")).length).toBe(2);
  });
  test("with nothing waiting and nothing asking for a check, priority does nothing at all", () => {
    const { s, log } = rig();
    let calls = 0;
    const h: StackHooks = { trigger: () => { calls++; }, sba: () => { calls++; } };
    priority(s, h);
    expect(calls).toBe(0);
    expect(log).toEqual([]);
  });
});

describe("simultaneous triggers are put on the stack in the controller's order (CR 603.3b)", () => {
  test("queued a, b, c: put on c first, so they resolve a, b, c (today's order)", () => {
    const { s, h, log, resolved } = rig();
    queueTrigger(s, FX_DRAW_UPKEEP, "a");
    queueTrigger(s, FX_DRAW_UPKEEP, "b");
    queueTrigger(s, FX_DRAW_UPKEEP, "c");
    priority(s, h);
    expect(log.filter((e) => e.startsWith("put:"))).toEqual(["put:2:2:c", "put:2:2:b", "put:2:2:a"]);
    expect(resolved).toEqual(["2:a", "2:b", "2:c"]);
  });
});

describe("a spell's own triggers resolve above it, and the spell is left alone (CR 601.2i, 603.3)", () => {
  test("a cast trigger is put on the stack on top of its spell and resolves first", () => {
    const { s, h, resolved } = rig();
    putOnStack(s, OBJ_SPELL, FX_NONE, "spell");
    queueTrigger(s, FX_DRAW_ENTERS, "trigger");
    priority(s, h);
    expect(resolved).toEqual([`${FX_DRAW_ENTERS}:trigger`]);
    expect(s.depth).toBe(1);
    resolveTop(s, "spell");
    expect(s.depth).toBe(0);
  });
});

describe("state-based actions are checked before triggers go on the stack (CR 117.5, 704.3)", () => {
  test("the check comes first, and a check that asks for another is repeated until none is performed", () => {
    const { s, log } = rig();
    const checks: number[] = [];
    const h: StackHooks = {
      trigger: () => {},
      sba: (bits) => { checks.push(bits); if (checks.length === 1) s.sbaDirty |= SBA_LIBRARY; },
    };
    s.sbaDirty = SBA_BOARD;
    queueTrigger(s, FX_DRAW_UPKEEP, "t");
    priority(s, h);
    expect(checks).toEqual([SBA_BOARD, SBA_LIBRARY]);
    const order = log.map((e) => e.split(":")[0]);
    expect(order).toEqual(["queue", "sba", "sba", "put", "resolve"]);
    expect(s.sbaDirty).toBe(0);
  });
  test("a trigger the check itself makes waits for the same priority and goes on after the check", () => {
    const { s } = rig();
    const seen: string[] = [];
    const h: StackHooks = { trigger: (_fx, src) => { seen.push(`trigger:${String(src)}`); }, sba: () => { seen.push("sba"); queueTrigger(s, FX_DRAW_ENTERS, "dies"); } };
    s.sbaDirty = SBA_BOARD;
    priority(s, h);
    expect(seen).toEqual(["sba", "trigger:dies"]);
  });
  test("with the check not asked, no check is made, even with triggers waiting", () => {
    const { s } = rig();
    let checks = 0;
    const h: StackHooks = { trigger: () => {}, sba: () => { checks++; } };
    queueTrigger(s, FX_DRAW_ENTERS, "t");
    priority(s, h);
    expect(checks).toBe(0);
  });
});

describe("one stack for the whole run, emptied per trial", () => {
  test("reset empties the stack, the queue and the check, and keeps the sink", () => {
    const { s } = rig();
    putOnStack(s, OBJ_SPELL, FX_NONE, "x");
    queueTrigger(s, FX_DRAW_ENTERS, "y");
    s.sbaDirty = SBA_BOARD | SBA_LIBRARY;
    const sink = s.sink;
    resetStack(s);
    expect([s.depth, s.pendN, s.sbaDirty]).toEqual([0, 0, 0]);
    expect(s.sink).toBe(sink);
  });
  test("a product stack has no sink and its arrays are the ones made once", () => {
    const s = newStack();
    expect(s.sink).toBeNull();
    const kind = s.kind;
    putOnStack(s, OBJ_SPELL, FX_NONE, "a");
    resolveTop(s, "a");
    queueTrigger(s, FX_DRAW_ENTERS, "a");
    priority(s, { trigger: () => {}, sba: () => {} });
    expect(s.kind).toBe(kind);
  });
  test("more than 64 waiting triggers is a defect, not a silent drop", () => {
    const s = newStack();
    for (let i = 0; i < 64; i++) queueTrigger(s, FX_DRAW_ENTERS, i);
    expect(() => queueTrigger(s, FX_DRAW_ENTERS, 64)).toThrow(/64/);
    expect(EV_QUEUE).toBe(2);
    expect(EV_PUT).toBe(0);
    expect(EV_RESOLVE).toBe(1);
  });
});
