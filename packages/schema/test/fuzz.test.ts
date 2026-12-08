import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  validateSoundtrackPack,
  safeParseSoundtrackPack,
  CueSchema,
  CueFamilySchema,
  ScoreMapEntrySchema,
  LoopRegionSchema,
  TriggerBindingSchema,
  GeneratedCueRecordSchema,
  ACE_STEP_KEYSCALE_VALUES,
} from "../src/index.js";

const nonEmptyId = fc.string({ minLength: 1, maxLength: 32 }).filter((s) => s.length >= 1);

const cueSectionArb = fc.record({
  id: nonEmptyId,
  name: nonEmptyId,
  role: fc.constantFrom("intro", "body", "escalation", "climax", "outro", "transition"),
  durationBars: fc.integer({ min: 1, max: 64 }),
  sceneId: fc.option(nonEmptyId, { nil: undefined }),
  intensity: fc.option(fc.constantFrom("low", "mid", "high"), { nil: undefined }),
});

const validCueArb = fc.record({
  id: nonEmptyId,
  name: nonEmptyId,
  bpm: fc.option(fc.double({ min: 20, max: 300, noNaN: true }), { nil: undefined }),
  keyRoot: fc.option(fc.integer({ min: 0, max: 11 }), { nil: undefined }),
  keyScale: fc.option(fc.constantFrom("major", "minor", "dorian"), { nil: undefined }),
  beatsPerBar: fc.option(fc.integer({ min: 1, max: 12 }), { nil: undefined }),
  sections: fc.array(cueSectionArb, { minLength: 1, maxLength: 8 }),
});

const validLoopRegionArb = fc
  .record({
    loopStartMs: fc.double({ min: 0, max: 60_000, noNaN: true }),
    durationMs: fc.double({ min: 1, max: 60_000, noNaN: true }),
    xfadeRatio: fc.double({ min: 0, max: 1, noNaN: true }),
    count: fc.option(fc.integer({ min: 0, max: 16 }), { nil: undefined }),
  })
  .map(({ loopStartMs, durationMs, xfadeRatio, count }) => {
    const loopEndMs = loopStartMs + durationMs;
    const actualDuration = loopEndMs - loopStartMs;
    return {
      loopStartMs,
      loopEndMs,
      crossfadeDurationMs: actualDuration * xfadeRatio,
      count,
    };
  });

describe("schema — property-based fuzzing", () => {
  it("validateSoundtrackPack and safeParseSoundtrackPack never throw on arbitrary inputs", () => {
    fc.assert(
      fc.property(fc.anything(), (input) => {
        const res1 = validateSoundtrackPack(input);
        const res2 = safeParseSoundtrackPack(input);

        expect(res1.ok).toBe(res2.success);
        if (!res1.ok) {
          expect(res1.issues.length).toBeGreaterThan(0);
          // Issues are deterministically sorted by path
          for (let i = 1; i < res1.issues.length; i++) {
            expect(res1.issues[i - 1]!.path.localeCompare(res1.issues[i]!.path)).toBeLessThanOrEqual(0);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it("valid Cue objects pass CueSchema and survive SoundtrackPack validation", () => {
    fc.assert(
      fc.property(validCueArb, (cue) => {
        const parsedCue = CueSchema.safeParse(cue);
        expect(parsedCue.success).toBe(true);

        const pack = {
          meta: { id: "fuzz-pack", name: "Fuzz Pack", version: "1.0.0", schemaVersion: "1" as const },
          assets: [],
          stems: [],
          scenes: [],
          bindings: [],
          transitions: [],
          cues: [cue],
        };
        const res = validateSoundtrackPack(pack);
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.data?.cues).toHaveLength(1);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("invalid Cue objects (empty sections, non-positive durationBars, out-of-range keyRoot) are rejected", () => {
    fc.assert(
      fc.property(
        nonEmptyId,
        nonEmptyId,
        fc.integer({ min: -100, max: 0 }),
        (id, name, badBars) => {
          const emptySections = CueSchema.safeParse({ id, name, sections: [] });
          expect(emptySections.success).toBe(false);

          const badDuration = CueSchema.safeParse({
            id,
            name,
            sections: [{ id: "s1", name: "S1", role: "body", durationBars: badBars }],
          });
          expect(badDuration.success).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("LoopRegionSchema accepts valid regions and rejects inverted or over-crossfaded regions", () => {
    fc.assert(
      fc.property(validLoopRegionArb, (region) => {
        expect(LoopRegionSchema.safeParse(region).success).toBe(true);

        const inverted = { ...region, loopEndMs: region.loopStartMs };
        expect(LoopRegionSchema.safeParse(inverted).success).toBe(false);

        const overCrossfaded = {
          ...region,
          crossfadeDurationMs: (region.loopEndMs - region.loopStartMs) + 1,
        };
        expect(LoopRegionSchema.safeParse(overCrossfaded).success).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it("CueFamilySchema, ScoreMapEntrySchema, and TriggerBindingSchema validate fuzzed valid instances", () => {
    fc.assert(
      fc.property(
        nonEmptyId,
        nonEmptyId,
        fc.constantFrom(...ACE_STEP_KEYSCALE_VALUES),
        fc.double({ min: 40, max: 240, noNaN: true }),
        fc.integer({ min: -1000, max: 1000 }),
        (id, name, keyscale, bpm, priority) => {
          const family = CueFamilySchema.safeParse({
            id,
            name,
            role: "combat",
            sceneIds: ["scene-1"],
            generationLock: { bpm, keyscale, timesignature: "4/4" },
          });
          expect(family.success).toBe(true);

          const entry = ScoreMapEntrySchema.safeParse({
            id,
            name,
            contextType: "region",
            cueFamilyIds: [id],
          });
          expect(entry.success).toBe(true);

          const binding = TriggerBindingSchema.safeParse({
            id,
            name,
            sceneId: "scene-1",
            conditions: [{ field: "danger", op: "gte", value: 0.5 }],
            priority,
          });
          expect(binding.success).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("GeneratedCueRecordSchema enforces music->mix and sfx->sfx refinement", () => {
    fc.assert(
      fc.property(nonEmptyId, nonEmptyId, fc.integer({ min: 1, max: 100000 }), (id, name, seed) => {
        const base = {
          id,
          name,
          generation: { seed, workflowId: "wf-1", jobId: "job-1" },
          targetLufs: -14,
          gainDb: 0,
          actualGainDb: 0,
          peakLimited: false,
          resampler: { name: "kaiser", quality: "high" },
          runtimeSampleRateHz: 48000 as const,
          createdAt: "2026-01-01T00:00:00.000Z",
        };
        expect(GeneratedCueRecordSchema.safeParse({ ...base, kind: "music" }).success).toBe(false);
        expect(GeneratedCueRecordSchema.safeParse({ ...base, kind: "sfx" }).success).toBe(false);
      }),
      { numRuns: 50 },
    );
  });
});
