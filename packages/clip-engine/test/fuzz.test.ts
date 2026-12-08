import { describe, it, expect } from "vitest";
import fc from "fast-check";
import type { ClipNote, Cue, LoopRegion } from "@motif-studio/schema";
import {
  clipAccentEveryN,
  clipAddGhostHits,
  clipDensifyNotes,
  clipNotesToMidi,
  clipReverse,
  clipRhythmScale,
  clipTranspose,
  crossfadeGain,
  midiToClipNotes,
  parseMidi,
  planGeneratedCuePlayback,
  quantizeTick,
  readVLQ,
  resolveCuePlan,
  resolveLoopPosition,
  sectionAtBar,
  sectionAtTick,
  TICKS_PER_BEAT,
  tickToBeat,
  validateLoopRegion,
  writeVLQ,
} from "../src/index.js";

const validNoteArb: fc.Arbitrary<ClipNote> = fc.record({
  pitch: fc.integer({ min: 0, max: 127 }),
  startTick: fc.integer({ min: 0, max: 16_384 }),
  durationTicks: fc.integer({ min: 1, max: 3_840 }),
  velocity: fc.integer({ min: 1, max: 127 }),
});

const validLoopRegionArb: fc.Arbitrary<LoopRegion> = fc
  .record({
    loopStartMs: fc.double({ min: 0, max: 30_000, noNaN: true }),
    durationMs: fc.double({ min: 1, max: 30_000, noNaN: true }),
    xfadeRatio: fc.double({ min: 0, max: 1, noNaN: true }),
    count: fc.integer({ min: 0, max: 8 }),
  })
  .map(({ loopStartMs, durationMs, xfadeRatio, count }) => {
    const loopEndMs = loopStartMs + durationMs;
    return {
      loopStartMs,
      loopEndMs,
      crossfadeDurationMs: (loopEndMs - loopStartMs) * xfadeRatio,
      count,
    };
  });

describe("clip-engine — property-based fuzzing", () => {
  it("writeVLQ and readVLQ round-trip across [0, 0x0fffffff] and reject invalid values", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0x0fffffff }), (n) => {
        const bytes = writeVLQ(n);
        expect(bytes.length).toBeGreaterThanOrEqual(1);
        expect(bytes.length).toBeLessThanOrEqual(4);
        const [decoded, consumed] = readVLQ(new DataView(bytes.buffer), 0);
        expect(decoded).toBe(n);
        expect(consumed).toBe(bytes.length);
      }),
      { numRuns: 300 },
    );

    expect(() => writeVLQ(-1)).toThrow();
    expect(() => writeVLQ(Number.NaN)).toThrow();
    expect(() => writeVLQ(1.5)).toThrow();
    expect(() => writeVLQ(0x10000000)).toThrow();
  });

  it("parseMidi never hangs on arbitrary bytes and cleanly throws or parses", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 512 }), (bytes) => {
        const copy = new Uint8Array(bytes);
        try {
          const midi = parseMidi(copy.buffer);
          expect(midi.ticksPerBeat).toBeGreaterThanOrEqual(0);
          expect(Array.isArray(midi.tracks)).toBe(true);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
        }
      }),
      { numRuns: 250 },
    );
  });

  it("clipNotesToMidi -> parseMidi -> midiToClipNotes preserves notes on valid inputs", () => {
    fc.assert(
      fc.property(
        fc.array(validNoteArb, { minLength: 0, maxLength: 24 }),
        fc.integer({ min: 40, max: 240 }),
        (notes, bpm) => {
          // Deduplicate overlapping identical pitch notes at identical start/end for clean pairing
          const unique: ClipNote[] = [];
          const activeUntil = new Map<number, number>();
          const sorted = [...notes].sort((a, b) => a.startTick - b.startTick || a.pitch - b.pitch);
          for (const n of sorted) {
            const busyUntil = activeUntil.get(n.pitch) ?? -1;
            if (n.startTick >= busyUntil) {
              unique.push(n);
              activeUntil.set(n.pitch, n.startTick + n.durationTicks);
            }
          }

          const buf = clipNotesToMidi(unique, bpm, TICKS_PER_BEAT);
          const parsed = parseMidi(buf);
          expect(parsed.tracks).toHaveLength(1);
          const roundTrip = midiToClipNotes(parsed.tracks[0]!, parsed.ticksPerBeat);
          expect(roundTrip).toHaveLength(unique.length);
          for (let i = 0; i < unique.length; i++) {
            expect(roundTrip[i]!.pitch).toBe(unique[i]!.pitch);
            expect(roundTrip[i]!.startTick).toBe(unique[i]!.startTick);
            expect(roundTrip[i]!.durationTicks).toBe(unique[i]!.durationTicks);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("loop-region functions uphold bounds, NaN rejection, and [0, 1] gain invariants", () => {
    fc.assert(
      fc.property(
        validLoopRegionArb,
        fc.double({ min: -1000, max: 100_000, noNaN: true }),
        fc.boolean(),
        (region, positionMs, isFirstIteration) => {
          expect(validateLoopRegion(region)).toEqual([]);

          const resolved = resolveLoopPosition(region, positionMs);
          if (positionMs >= region.loopStartMs) {
            expect(resolved).toBeGreaterThanOrEqual(region.loopStartMs);
            expect(resolved).toBeLessThanOrEqual(region.loopEndMs);
          } else {
            expect(resolved).toBe(positionMs);
          }

          const gain = crossfadeGain(region, positionMs, isFirstIteration);
          expect(Number.isFinite(gain)).toBe(true);
          expect(gain).toBeGreaterThanOrEqual(0);
          expect(gain).toBeLessThanOrEqual(1);
        },
      ),
      { numRuns: 200 },
    );

    expect(validateLoopRegion({ loopStartMs: Number.NaN, loopEndMs: 1000 }).length).toBeGreaterThan(0);
    expect(validateLoopRegion({ loopStartMs: 0, loopEndMs: Number.POSITIVE_INFINITY }).length).toBeGreaterThan(0);
  });

  it("cue-scheduler and generated-playback resolve ticks, bars, and sections consistently", () => {
    const sectionArb = fc.record({
      id: fc.stringMatching(/^s-[a-z0-9]{1,8}$/),
      name: fc.string({ minLength: 1, maxLength: 12 }),
      role: fc.constantFrom("intro" as const, "body" as const, "climax" as const, "outro" as const),
      durationBars: fc.integer({ min: 1, max: 16 }),
    });

    fc.assert(
      fc.property(
        fc.integer({ min: 40, max: 240 }),
        fc.integer({ min: 1, max: 8 }),
        fc.array(sectionArb, { minLength: 1, maxLength: 6 }),
        fc.integer({ min: -1000, max: 50_000 }),
        fc.double({ min: 1, max: 180, noNaN: true }),
        (bpm, beatsPerBar, sections, probeTick, measuredDurationSec) => {
          const cue: Cue = { id: "cue-fuzz", name: "Fuzz", bpm, beatsPerBar, sections };
          const plan = resolveCuePlan(cue);

          expect(plan.totalBars).toBe(sections.reduce((acc, s) => acc + s.durationBars, 0));
          expect(plan.totalTicks).toBe(plan.totalBars * beatsPerBar * TICKS_PER_BEAT);
          expect(sectionAtTick(plan, plan.totalTicks)).toBeNull();
          expect(sectionAtBar(plan, plan.totalBars)).toBeNull();

          if (plan.totalTicks > 0) {
            const boundedTick = ((probeTick % plan.totalTicks) + plan.totalTicks) % plan.totalTicks;
            expect(sectionAtTick(plan, boundedTick)).not.toBeNull();
          }

          const beat = tickToBeat(probeTick, bpm, beatsPerBar);
          expect(beat).toBeGreaterThanOrEqual(0);
          expect(beat).toBeLessThan(beatsPerBar);

          expect(quantizeTick(Math.max(0, probeTick), bpm, beatsPerBar, "beat") % TICKS_PER_BEAT).toBe(0);

          const genPlan = planGeneratedCuePlayback(cue, measuredDurationSec, "gen-1");
          expect(genPlan.loopTailSec).toBeGreaterThanOrEqual(0);
          for (const sec of genPlan.sections) {
            expect(sec.endSec).toBeLessThanOrEqual(measuredDurationSec + 1e-9);
            expect(sec.endSec).toBeGreaterThanOrEqual(sec.startSec);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("clip transforms maintain valid ClipNote invariants even with extreme parameters", () => {
    fc.assert(
      fc.property(
        fc.array(validNoteArb, { minLength: 0, maxLength: 16 }),
        fc.integer({ min: -48, max: 48 }),
        fc.double({ min: -2, max: 4, noNaN: false }),
        fc.integer({ min: -2, max: 6 }),
        fc.integer({ min: -50, max: 50 }),
        fc.integer({ min: -10, max: 240 }),
        (notes, semitones, scaleFactor, stepN, boost, ghostOffset) => {
          const transformed = [
            clipTranspose(notes, semitones),
            clipReverse(notes),
            clipRhythmScale(notes, scaleFactor),
            clipAccentEveryN(notes, stepN, boost),
            clipAddGhostHits(notes, 60, ghostOffset),
            clipDensifyNotes(notes, stepN, ghostOffset),
          ];

          for (const list of transformed) {
            for (const n of list) {
              expect(Number.isFinite(n.pitch)).toBe(true);
              expect(n.pitch).toBeGreaterThanOrEqual(0);
              expect(n.pitch).toBeLessThanOrEqual(127);
              expect(Number.isFinite(n.startTick)).toBe(true);
              expect(n.startTick).toBeGreaterThanOrEqual(0);
              expect(Number.isFinite(n.durationTicks)).toBe(true);
              expect(n.durationTicks).toBeGreaterThanOrEqual(1);
              expect(Number.isFinite(n.velocity)).toBe(true);
              expect(n.velocity).toBeGreaterThanOrEqual(0);
              expect(n.velocity).toBeLessThanOrEqual(127);
            }
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
