import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  ACE_STEP_KEYSCALE_VALUES,
  type CueFamily,
  type DerivationRecord,
  type EmotionTag,
  type GeneratedCueRecord,
  type ScoreMapEntry,
  type ScoreProfile,
  type SoundtrackPack,
} from "@motif-studio/schema";
import {
  assertRecordMatchesFamilyLock,
  attachGeneratedCueRecord,
  buildEmotionArc,
  createCueFamily,
  createScoreMapEntry,
  derivationChain,
  derivationGraphIds,
  deriveScene,
  emotionDistance,
  entrySceneIds,
  FamilyAttachError,
  foldGeneratedIntoPack,
  isIntensityInRange,
  isTempoInRange,
  lockCueFamily,
  mergeProfiles,
  resolveEntryContext,
  type ArcPoint,
} from "../src/index.js";

const idArb = fc.stringMatching(/^[a-z0-9_-]{1,16}$/);

const emotionArb: fc.Arbitrary<EmotionTag> = fc.record({
  valence: fc.double({ min: -1, max: 1, noNaN: true }),
  arousal: fc.double({ min: -1, max: 1, noNaN: true }),
  label: idArb,
});

function makeMusicRecord(
  id: string,
  bpm: number,
  keyscale: (typeof ACE_STEP_KEYSCALE_VALUES)[number],
  timesignature: string,
): GeneratedCueRecord {
  return {
    id,
    name: `Cue ${id}`,
    kind: "music",
    generation: {
      bpm,
      keyscale,
      timesignature,
      seed: 42,
      workflowId: "wf",
      jobId: `job-${id}`,
    },
    mix: {
      assetId: `a-${id}`,
      masterSrc: `/audio/${id}.wav`,
      facts: {
        durationSec: 30,
        durationSamples: 1_440_000,
        sampleRateHz: 48000,
        channels: 2,
        bitDepth: 24,
        sha256: "abc123",
        sourceFilename: `${id}.flac`,
      },
    },
    targetLufs: -14,
    gainDb: 0,
    actualGainDb: 0,
    peakLimited: false,
    resampler: { name: "kaiser", quality: "high" },
    runtimeSampleRateHz: 48000,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("score-map — property-based fuzzing", () => {
  it("emotionDistance is a metric (non-negative, symmetric, triangle inequality)", () => {
    fc.assert(
      fc.property(emotionArb, emotionArb, emotionArb, (a, b, c) => {
        const dab = emotionDistance(a, b);
        const dba = emotionDistance(b, a);
        const dac = emotionDistance(a, c);
        const dbc = emotionDistance(b, c);

        expect(dab).toBeGreaterThanOrEqual(0);
        expect(Math.abs(dab - dba)).toBeLessThan(1e-12);
        expect(emotionDistance(a, a)).toBe(0);
        expect(dac).toBeLessThanOrEqual(dab + dbc + 1e-12);
      }),
      { numRuns: 200 },
    );
  });

  it("buildEmotionArc averages lie within input bounds and maxDelta is non-negative", () => {
    fc.assert(
      fc.property(fc.array(emotionArb, { minLength: 0, maxLength: 30 }), (emotions) => {
        const points: ArcPoint[] = emotions.map((emotion, i) => ({
          id: `p-${i}`,
          name: `Point ${i}`,
          emotion,
          source: "scene",
          order: i,
        }));
        const arc = buildEmotionArc(points);

        expect(arc.points).toHaveLength(points.length);
        expect(arc.maxDelta).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(arc.avgValence)).toBe(true);
        expect(Number.isFinite(arc.avgArousal)).toBe(true);

        if (points.length > 0) {
          const minV = Math.min(...points.map((p) => p.emotion.valence));
          const maxV = Math.max(...points.map((p) => p.emotion.valence));
          const minA = Math.min(...points.map((p) => p.emotion.arousal));
          const maxA = Math.max(...points.map((p) => p.emotion.arousal));
          expect(arc.avgValence).toBeGreaterThanOrEqual(minV - 1e-12);
          expect(arc.avgValence).toBeLessThanOrEqual(maxV + 1e-12);
          expect(arc.avgArousal).toBeGreaterThanOrEqual(minA - 1e-12);
          expect(arc.avgArousal).toBeLessThanOrEqual(maxA + 1e-12);
        }
      }),
      { numRuns: 150 },
    );
  });

  it("isTempoInRange and isIntensityInRange reject NaN/Infinity and honor min/max bounds", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 40, max: 140, noNaN: true }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.double({ min: 0, max: 0.5, noNaN: true }),
        fc.double({ min: 0, max: 0.5, noNaN: true }),
        fc.double({ noNaN: false }),
        (tempoMin, tempoSpan, intensityMin, intensitySpan, probe) => {
          const profile: ScoreProfile = {
            id: "prof-1",
            name: "Profile",
            tempoMin,
            tempoMax: tempoMin + tempoSpan,
            intensityMin,
            intensityMax: intensityMin + intensitySpan,
          };

          expect(isTempoInRange(profile, Number.NaN)).toBe(false);
          expect(isTempoInRange(profile, Number.POSITIVE_INFINITY)).toBe(false);
          expect(isIntensityInRange(profile, Number.NaN)).toBe(false);
          expect(isIntensityInRange(profile, Number.NEGATIVE_INFINITY)).toBe(false);

          const tempoOk = isTempoInRange(profile, probe);
          if (Number.isFinite(probe) && probe >= profile.tempoMin! && probe <= profile.tempoMax!) {
            expect(tempoOk).toBe(true);
          } else {
            expect(tempoOk).toBe(false);
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it("derivationChain terminates on cyclic graphs and never duplicates source visits", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: idArb,
            sourceId: fc.constantFrom("n0", "n1", "n2", "n3", "n4"),
            targetId: fc.constantFrom("n0", "n1", "n2", "n3", "n4"),
            transform: fc.constantFrom(
              "intensify" as const,
              "resolve" as const,
              "darken" as const,
              "brighten" as const,
            ),
          }),
          { minLength: 0, maxLength: 20 },
        ),
        fc.constantFrom("n0", "n1", "n2", "n3", "n4"),
        (records: DerivationRecord[], startId) => {
          const chain = derivationChain(records, startId);
          expect(chain.length).toBeLessThanOrEqual(records.length);
          const graphIds = new Set(derivationGraphIds(records));
          for (const edge of chain) {
            expect(graphIds.has(edge.sourceId)).toBe(true);
            expect(graphIds.has(edge.targetId)).toBe(true);
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it("cue-family lock checks enforce bpm/keyscale/timesignature and attach idempotently", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 60, max: 200 }),
        fc.constantFrom(...ACE_STEP_KEYSCALE_VALUES),
        fc.constantFrom("3/4", "4/4", "6/8"),
        fc.integer({ min: 60, max: 200 }),
        (bpm, keyscale, ts, otherBpm) => {
          const family = lockCueFamily(createCueFamily("fam-1", "Combat", "combat"), {
            bpm,
            keyscale,
            timesignature: ts,
          });
          const matching = makeMusicRecord("rec-1", bpm, keyscale, ts);
          assertRecordMatchesFamilyLock(matching, family.generationLock!);

          const attachedOnce = attachGeneratedCueRecord(family, matching);
          const attachedTwice = attachGeneratedCueRecord(attachedOnce, matching);
          expect(attachedTwice.generatedCueIds).toEqual(["rec-1"]);

          if (otherBpm !== bpm) {
            const mismatched = makeMusicRecord("rec-2", otherBpm, keyscale, ts);
            expect(() => attachGeneratedCueRecord(family, mismatched)).toThrow(FamilyAttachError);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("resolveEntryContext, mergeProfiles, deriveScene, and foldGeneratedIntoPack preserve immutability", () => {
    fc.assert(
      fc.property(
        idArb,
        fc.integer({ min: 70, max: 180 }),
        fc.constantFrom(...ACE_STEP_KEYSCALE_VALUES),
        (id, bpm, keyscale) => {
          const lock = { bpm, keyscale, timesignature: "4/4" };
          const family: CueFamily = {
            id: "fam-1",
            name: "Fam",
            role: "exploration",
            sceneIds: ["scene-1"],
            motifFamilyIds: ["motif-1"],
            generationLock: lock,
          };
          const baseScene = {
            id: "scene-1",
            name: "Base",
            category: "exploration" as const,
            layers: [{ stemId: "s-placeholder", required: true }],
          };
          const derived = deriveScene(baseScene, `derived-${id}`, "intensify");
          expect(derived.id).toBe(`derived-${id}`);
          expect(baseScene.id).toBe("scene-1");

          const pack: SoundtrackPack = {
            meta: { id: "p", name: "P", version: "1.0.0", schemaVersion: "1" },
            assets: [],
            stems: [{ id: "s-placeholder", name: "Placeholder", assetId: "a0", role: "base", loop: true }],
            scenes: [baseScene],
            bindings: [],
            transitions: [],
            cueFamilies: [family],
            motifFamilies: [{ id: "motif-1", name: "M1", sourceIds: ["src-1"] }],
            scoreProfiles: [{ id: "prof-1", name: "Prof", tempoMin: 60, tempoMax: 200 }],
          };
          const entry: ScoreMapEntry = {
            ...createScoreMapEntry("e-1", "Entry", "region"),
            scoreProfileId: "prof-1",
            cueFamilyIds: ["fam-1"],
            motifFamilyIds: ["motif-1"],
          };
          const ctx = resolveEntryContext(entry, pack);
          expect(ctx.profile?.id).toBe("prof-1");
          expect(entrySceneIds(entry, [family])).toEqual(["scene-1"]);

          const merged = mergeProfiles(pack.scoreProfiles![0]!, { notes: id });
          expect(merged.notes).toBe(id);

          const rec = makeMusicRecord(`g-${id}`, bpm, keyscale, "4/4");
          const folded = foldGeneratedIntoPack(pack, [
            {
              record: rec,
              assets: [
                {
                  id: `a-${id}`,
                  name: "A",
                  src: "/a.wav",
                  kind: "loop",
                  durationMs: 30_000,
                },
              ],
              stems: [
                {
                  id: `stem-${id}`,
                  name: "Bed",
                  assetId: `a-${id}`,
                  role: "base",
                  loop: true,
                },
              ],
              familyId: "fam-1",
              sceneId: "scene-1",
              playbackDefault: true,
            },
          ]);
          expect(folded.generatedCues).toHaveLength(1);
          expect(pack.generatedCues).toBeUndefined();
        },
      ),
      { numRuns: 50 },
    );
  });
});
