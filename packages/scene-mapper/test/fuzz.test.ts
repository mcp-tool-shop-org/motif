import { describe, it, expect } from "vitest";
import fc from "fast-check";
import type { SoundtrackPack, TriggerBinding, TriggerCondition } from "@motif-studio/schema";
import {
  evaluateCondition,
  GameStateManager,
  resolveScene,
  resolveStingers,
  simulateTimeline,
  StingerCooldownTracker,
  validateTimeline,
  type GameState,
  type SessionTimeline,
} from "../src/index.js";

const safeFieldArb = fc.constantFrom("danger", "mode", "inCombat", "location", "alert_level", "faction");
const protoFieldArb = fc.constantFrom("toString", "constructor", "valueOf", "hasOwnProperty", "__proto__");
const opArb = fc.constantFrom<TriggerCondition["op"]>("eq", "neq", "gt", "gte", "lt", "lte", "includes");
const primitiveArb = fc.oneof(
  fc.string({ maxLength: 16 }),
  fc.double({ min: -100, max: 100, noNaN: true }),
  fc.boolean(),
);

const gameStateArb: fc.Arbitrary<GameState> = fc.dictionary(
  safeFieldArb,
  primitiveArb,
);

function makePack(bindings: TriggerBinding[]): SoundtrackPack {
  return {
    meta: { id: "fuzz-pack", name: "Fuzz Pack", version: "1.0.0", schemaVersion: "1" },
    assets: [{ id: "a1", name: "A1", src: "/a1.wav", kind: "loop", durationMs: 5000 }],
    stems: [{ id: "s1", name: "S1", assetId: "a1", role: "base", loop: true }],
    scenes: [
      { id: "scene-a", name: "Scene A", category: "exploration", layers: [{ stemId: "s1" }] },
      { id: "scene-b", name: "Scene B", category: "combat", layers: [{ stemId: "s1" }] },
    ],
    bindings,
    transitions: [],
    stingers: [
      {
        id: "st-combat",
        name: "Combat Hit",
        assetId: "a1",
        conditions: [{ field: "inCombat", op: "eq", value: true }],
        priority: 10,
        cooldownMs: 1000,
      },
    ],
  };
}

describe("scene-mapper — property-based fuzzing", () => {
  it("evaluateCondition ignores Object.prototype properties and handles NaN safely", () => {
    fc.assert(
      fc.property(protoFieldArb, opArb, primitiveArb, gameStateArb, (field, op, value, state) => {
        const res = evaluateCondition({ field, op, value }, state);
        expect(res.matched).toBe(false);
        expect(res.actualValue).toBeUndefined();

        const nanRes = evaluateCondition(
          { field: "danger", op: "gt", value: 0 },
          { danger: Number.NaN },
        );
        expect(nanRes.matched).toBe(false);
      }),
      { numRuns: 150 },
    );
  });

  it("resolveScene is deterministic and partitions all bindings into matched/rejected", () => {
    const bindingArb: fc.Arbitrary<TriggerBinding> = fc.record({
      id: fc.stringMatching(/^b-[0-9]{1,4}$/),
      name: fc.string({ minLength: 1, maxLength: 16 }),
      sceneId: fc.constantFrom("scene-a", "scene-b"),
      conditions: fc.array(
        fc.record({
          field: safeFieldArb,
          op: opArb,
          value: primitiveArb,
        }),
        { minLength: 1, maxLength: 3 },
      ),
      priority: fc.integer({ min: -100, max: 100 }),
      stopProcessing: fc.boolean(),
    });

    fc.assert(
      fc.property(
        fc.array(bindingArb, { maxLength: 12 }),
        gameStateArb,
        (rawBindings, state) => {
          const bindings = rawBindings.map((b, idx) => ({ ...b, id: `b-${idx}` }));
          const pack = makePack(bindings);
          const r1 = resolveScene(pack, state);
          const r2 = resolveScene(pack, state);

          expect(r1).toEqual(r2);
          expect(r1.matchedBindingIds.length + r1.rejectedBindingIds.length).toBe(bindings.length);

          if (r1.matchedBindingIds.length > 0) {
            expect(r1.winningBindingId).toBeDefined();
            const winner = bindings.find((b) => b.id === r1.winningBindingId)!;
            const maxMatchedPriority = Math.max(
              ...r1.evaluations.filter((e) => e.matched).map((e) => e.priority),
            );
            expect(winner.priority).toBe(maxMatchedPriority);
          } else {
            expect(r1.winningBindingId).toBeUndefined();
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it("simulateTimeline sorts events, preserves length, and validateTimeline catches unsorted/negative/overflow events", () => {
    const eventArb = fc.record({
      timeMs: fc.integer({ min: 0, max: 60_000 }),
      state: gameStateArb,
    });

    fc.assert(
      fc.property(
        fc.array(eventArb, { minLength: 0, maxLength: 15 }),
        fc.integer({ min: 0, max: 60_000 }),
        (events, durationMs) => {
          const pack = makePack([
            {
              id: "b1",
              name: "Combat",
              sceneId: "scene-b",
              conditions: [{ field: "inCombat", op: "eq", value: true }],
              priority: 10,
            },
          ]);
          const timeline: SessionTimeline = {
            id: "tl-fuzz",
            name: "Fuzz Timeline",
            events,
            durationMs,
          };

          const sim = simulateTimeline(pack, timeline);
          expect(sim.steps).toHaveLength(events.length);
          for (let i = 1; i < sim.steps.length; i++) {
            expect(sim.steps[i]!.event.timeMs).toBeGreaterThanOrEqual(sim.steps[i - 1]!.event.timeMs);
          }

          const warnings = validateTimeline(timeline);
          if (events.length === 0) {
            expect(warnings.some((w) => w.includes("no events"))).toBe(true);
          }
          if (events.length > 0 && events[events.length - 1]!.timeMs > durationMs) {
            expect(warnings.some((w) => w.includes("exceeds timeline duration"))).toBe(true);
          }
        },
      ),
      { numRuns: 100 },
    );

    expect(
      validateTimeline({
        id: "neg",
        name: "Neg",
        events: [{ timeMs: -5, state: {} }],
        durationMs: -1,
      }).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("GameStateManager and StingerCooldownTracker uphold history cap and cooldown invariants", () => {
    fc.assert(
      fc.property(
        fc.array(gameStateArb, { minLength: 1, maxLength: 20 }),
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 0, max: 5000 }),
        (updates, maxHistorySize, nowMs) => {
          const pack = makePack([
            {
              id: "b1",
              name: "Combat",
              sceneId: "scene-b",
              conditions: [{ field: "inCombat", op: "eq", value: true }],
              priority: 10,
            },
          ]);
          const manager = new GameStateManager({ maxHistorySize });
          for (const u of updates) {
            manager.pushDelta(pack, u);
          }
          expect(manager.getHistory().length).toBeLessThanOrEqual(maxHistorySize);

          const tracker = new StingerCooldownTracker();
          const stinger = pack.stingers![0]!;
          const stRes = resolveStingers(pack, { inCombat: true });
          expect(tracker.filterByCooldown(pack, stRes.triggered, nowMs)).toHaveLength(1);
          tracker.recordFire(stinger.id, nowMs);
          expect(tracker.canFire(stinger, nowMs + 500)).toBe(false);
          expect(tracker.canFire(stinger, nowMs + 1000)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});
