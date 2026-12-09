# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.3.2] - 2026-12-08

### Security & Supply Chain
- **OpenSSF Scorecard & Best Practices hardening:** Added weekly OpenSSF Scorecard workflow (`#42`), `SECURITY.md` / `CONTRIBUTING.md` governance updates, pinned workflow actions to 40-char commit SHAs (including `sigstore/cosign-installer` in `release.yml`), and added the OpenSSF Best Practices Passing badge (`#43`, `#44`, `#45`)
- **Property fuzzing:** Added `fast-check` property-based fuzz tests and input bounds hardening across parsing/scheduling/mapping modules (`#43`)
- **Dependency audit remediation:** Cleared root `pnpm audit` advisories via `vitest` 4 and `minimatch` overrides (`#40`), and enforced the `pnpm audit --prod --audit-level=high` gate in CI (`#38`)

### Fixed
- **CI & tooling:** Consolidated Dependabot actions, added PR site build verification in `pages.yml`, upgraded to ESLint 10 (`#41`), and pinned Atlas `1.28.0` (`#39`)
- **Release workflow:** Added `verify` to `publish-npm` `needs:` in `.github/workflows/release.yml` so `needs.verify.outputs.tag` and `needs.verify.outputs.version` resolve on tag pushes

## [1.3.1] - 2026-12-01

- fix(deps): migrate pnpm overrides to pnpm-workspace.yaml and resolve 78 advisories (#35)
- fix(deps): upgrade site Astro 7 / Starlight 0.43 to resolve all 11 site/ advisories (#36)

## [1.3.0] - 2026-08-22

### Added
- **Content-addressed ingest.** A take whose input FLACs still hash to what the previous ingest recorded — with the same loudness target, generation identity and resampler, and all masters present — is reused instead of decoded again. Re-running a built pack drops from ~14 min to ~1 s, and an interrupted run resumes instead of restarting
- `deriveIngestResult` — assets, stems, scene and cue are derived from the record in one place, called by both the fresh and cached ingest paths so they cannot drift apart
- `--force` on `ingest:library` re-decodes everything even when the cache would hit (proves the pipeline still reproduces its own output byte-for-byte)
- `--skip-defective` on `ingest:library` narrows the andon from the run to the take: a malformed artifact is still refused and never folded, the remaining packs finish, every failure is listed, and the process exits non-zero
- Ingest reports fresh-vs-reused take counts and elapsed time
- Built-in genre library catalog completed to 24 packs / 233 cues / 2 takes per cue, with the folded manifest committed
- Generation ingest lane: cloud-run artifacts (ACE-Step mix + Demucs stems + SA3 SFX + LUFS manifests) become 48 kHz normalized masters and `GeneratedCueRecord`s that `score-map` / `clip-engine` can consume
- `@motif-studio/schema` types for generation identity (params + measured duration/rate/LUFS/hashes) and optional `generatedCues` on the pack
- Kaiser-windowed sinc resampler (44.1 kHz → 48 kHz), LUFS manifest parse, stem sample-count alignment, near-silent vocals bleed check
- Thin Comfy Cloud client: `POST /api/prompt` (API-format only), job poll, `/api/view` download — UI-format graphs and `workflow_id` run are andon, not guessed
- Cue-family generation lock (bpm / keyscale / timesignature) — mismatched attach is a typed error
- Demucs stem → intensity map (low = no drums, mid = bed, high = all) and generated-cue playback / transition plans using measured file duration
- Grounded family generation locks + proposed style-tag spec (spend gated)
- Wave-2 consumption: 60 s production unit, ACE-Step keyscale enum, house-grammar style tags, fold generated beds onto Grounded scenes for studio playback

### Changed
- The playback bed is chosen from the measured ingest — the lowest-seed take that cleared the +6 dB boost cap, falling back to the lowest seed when every take capped. Previously lowest-seed-wins, which left rescue re-rolls inert for cues whose A and B takes had both collapsed
- One FLAC decoder is held for the process and reset between files rather than instantiated per file. Measured at 417.4 s vs 414.0 s baseline over ten takes — **not** a throughput win, kept only because it is strictly less work

### Fixed
- Music ingest applies one joint peak clamp across mix + stems so a hot stem cannot take a different gain than the mix
- `options.targetLufs` now drives `ingestGainDb` (the record no longer claims a target the gain path ignored)
- Confirmation-run fixture identity: tests now use the run3 / `b81c6dbf` set (mix sha256 `e8860678…`); run1 remains a valid receipt of job `6c99f797`
- Root vitest config globbed `*.test.ts` only, so 93 Studio tests never ran in CI; the root run now delegates to each package's own config

### Tests
- 1,709 tests across 74 files (up from 1,116 at 1.2.0), including 9 covering ingest-cache invalidation on changed input bytes, deleted master, re-pointed job id, changed loudness target, and changed id/name

## [1.2.0] - 2026-04-13

### Added
- Delete confirmation dialog — destructive operations require confirmation
- Search and filter on entity lists (Assets, Scenes, Clips, Stems) with alphabetical sorting
- Bar-sync transition mode — scene changes align to musical bar boundaries
- Cooldown-fade transition mode — sequential fade-out before scene switch
- Audio format metadata (codec, sampleRate, channels, bitDepth) in runtime pack exports
- Content hash (FNV-1a) and exportedAt timestamp on exported runtime packs
- Transport error event emission for external monitoring
- Scene resolution warnings surfaced via console.warn
- Concurrency-limited asset loading (max 4 parallel fetches)
- Dynamic bus creation with clearMixer() support
- Background-tab recovery for clip loop scheduling
- Crossfade timing safety margin (+50ms) to prevent AudioContext/setTimeout drift
- Export validation gate — broken packs blocked before serialization
- Autosave quota error surfacing and schema validation on load
- ConfirmDialog component for destructive actions

### Fixed
- Schema/type divergence: SceneSchema missing clipLayers, SoundtrackPack missing performanceCaptures
- MIDI parser bounds checking on VLQ reads (truncated/malformed input)
- Undo debounce bypassed for destructive operations (force mode)
- Scene mapper stopProcessing now respects priority sort order
- Floating-point drift in automation sampleLane
- Chorus FX type guard uses robust discriminant (curve vs drive)
- Clip layer sort-index mismatch in ScenesScreen after reorder
- CSS border override in tab buttons (4 screens)
- Non-unique entity IDs (Date.now → crypto.randomUUID)
- Autosave subscriber redundant dirty flag
- renderer.ts unnecessary AudioContext cast
- layersByStEm typo in scene-player and renderer

### Changed
- Undo system uses structuredClone instead of JSON.parse/stringify
- Runtime pack schema accepts extensible scene categories and stem roles
- Root tsconfig.json includes all 16 packages
- Codecov action SHA-pinned
- Security audit merged into ci.yml (manual dispatch only)
- Removed stale apps/docs directory

### Tests
- 1,116 tests (up from 975): +141 new tests
- New test files: transport, transition-player, fx, loader
- Schema refinement tests: ClipNote bounds, SampleSlice, ScoreProfile ranges
- Scene mapper stopProcessing priority tests
- MIDI VLQ bounds tests, clip-player loop tests

## [1.1.0] - 2026-03-28

### Added
- Multi-oscillator synth voices with unison/supersaw (2-4 oscillators, up to 8 unison voices)
- LFO modulation system (filter cutoff, amplitude tremolo, pitch vibrato)
- Sample-based instrument support (SampleVoice with piano/strings/guitar templates)
- 4 new effects: chorus, distortion (soft/hard/tube), phaser, limiter
- Per-stem insert effects (4 FX slots per stem)
- MIDI import/export (Standard MIDI File parser and serializer)
- Real-time clip preview and click-to-audition on NoteGrid
- Metronome with AudioContext-scheduled click track
- 10 drum pattern presets (four-on-floor, breakbeat, trap, ambient, etc.)
- 24-bit and 32-bit float WAV export at 44.1/48/96kHz
- Undo/redo system (50-deep stack, 500ms debounce, Ctrl+Z/Ctrl+Shift+Z)
- Project save/load with localStorage autosave and .motif.json files
- Keyboard shortcuts (Space=play, Escape=stop, 1-9=screens, ?=overlay, Ctrl+S=save)
- Global BPM and time signature in transport bar
- React error boundary with dark-themed recovery UI
- 6 new synth presets: Deep Bass, Soft Keys, Supersaw, Ambient Texture + updated Warm Pad, Bright Lead

### Fixed
- 91 health findings across 5 domains (schema, engine, studio, infrastructure, CI)
- Zod schema now includes instruments, clips, cues fields (previously silently stripped)
- Cyrillic character in captureToСue function name
- All 42 pre-existing test failures (SidebarNav icon regex mismatch)
- Entity ID mutation bug across all CRUD operations
- SHA-pinning in GitHub Actions workflows (was cosmetic, now functional)
- AudioContext creation graceful fallback
- Browser audio policy resume error surfacing
- Fetch timeout (30s) and content-type validation for audio assets
- Delay feedback safety limiter (capped at 0.95)
- Crossfade master gain preservation
- setInterval drift replaced with AudioContext lookahead scheduling
- Division-by-zero guards in automation interpolation and envelope evaluation
- Transport error cleanup (stops stale timers/nodes on error)

### Changed
- Default WAV export: 24-bit/48kHz (was 16-bit/44.1kHz)
- Test count: 576 → 1,002
- InstrumentVoice interface accepts BaseAudioContext (was AudioContext)
- PlaybackEventType expanded with cue and transition events

## [1.0.4] - 2026-03-27

### Added
- FL Studio-style Arrangement screen as new default landing page
- Real-time synth clip playback in ScenePlayer via InstrumentRack voices
- AI Enhance panel with algorithmic music suggestions (drums, bass, harmony, arpeggio, variations)
- Grouped sidebar navigation (Create/Pack/Quality/Advanced)
- synthDemoPack seed data with 11 clips across 5 game scenes
- Offline WAV rendering of clip layers in CueRenderer

## [1.0.3] - 2026-03-25

### Added
- 9 workspace health tests (version consistency, scope, license, ESM, CHANGELOG)
- SHA-pinned CI actions for supply-chain safety

### Fixed
- Made `pnpm audit` non-blocking in CI (transitive dep CVEs)

## [1.0.2] - 2026-03-11

### Added

- Example packs: minimal and starter-adventure with per-pack READMEs
- Handbook entry point links in main README (Building a Cue, Custom Samples, World Scoring, Architecture)

### Changed

- Dependabot config: monthly interval, limit 3 PRs (was weekly/10)

## [1.0.1] - 2026-03-11

### Added

- Dependency vulnerability scanning in CI (`pnpm audit` step)
- Scheduled weekly security audit workflow (`.github/workflows/security.yml`)
- Dependabot configuration for npm and GitHub Actions dependencies
- Architecture map handbook chapter (09-architectural-flow.md)
- 26 new handbook chapters completing the full 40-chapter operating manual:
  - Part II: Apps, Core Packages, Musical/Playback Packages, Architectural Flow
  - Part III: SoundtrackPack Overview, Asset Model, Stems/Scenes/Clips, Bindings/Transitions, Clip Composition, Cue Structure, Sample Workflow, World Scoring, Automation/Orchestration, Library/Recall, Runtime Pack Contract
  - Part IV: Project, Assets, Sample Lab, Stems/Scenes, Clips, Score Map, Automation, Library screens
  - Part VI: Testing Strategy, Build/Lint/CI, Evolving the Data Model
- Expanded example pack documentation with workflow descriptions

### Changed

- Bumped pinned pnpm version from 10.28.2 to 10.32.1
- Updated repository overview to include all 16 packages (was missing clip-engine, instrument-rack, music-theory, playback-engine)
- Updated package boundaries table to cover all 16 packages
- Completed SCORECARD.md with actual assessment (42/50 pre-remediation → 47/50 post-remediation)
- Closed SHIP_GATE.md dependency scanning items (previously skipped)
- Closed SHIP_GATE.md translations soft-gate item
- Marked landing page as honestly deferred to post-v1

## [1.0.0] - 2026-03-10

### Added

- Studio app with 13 authoring screens (Overview, Assets, Stems, Scenes, Bindings, Transitions, Clips, Sample Lab, Score Map, Automation, Library, Review, Preview)
- 15 core packages covering schema, audio, composition, scoring, automation, playback, and export
- Documentation site (Astro)
- Comprehensive handbook (40 chapters)
- 299+ unit tests across all packages
- CI pipeline with lint, typecheck, test, and build
- Example packs and test fixtures
