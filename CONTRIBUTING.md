# Contributing to Motif

Thank you for contributing to Motif (`mcp-tool-shop-org/motif`)!

## Development Setup

1. Clone the repository and install workspace dependencies using the committed lockfile (Node >= 22, pnpm >= 10):

   ```bash
   pnpm install --frozen-lockfile
   ```

2. Build all workspace packages:

   ```bash
   pnpm build
   ```

3. Run lint, typecheck, and the unit + `fast-check` property-based fuzz test suites:

   ```bash
   pnpm lint
   pnpm typecheck
   pnpm vitest run
   ```

4. Verify dependency audits, architecture boundaries, and the landing site build:

   ```bash
   pnpm audit --prod --audit-level=high
   npm --prefix site ci
   npm --prefix site audit --audit-level=high
   npm --prefix site run build
   npx --yes @dogfood-lab/atlas@1.28.0 check
   ```

## Pull Request Guidelines

- Keep changes focused and ensure `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm vitest run` pass with zero errors or warnings.
- Add or update unit tests and `fast-check` property-based fuzz tests for any new or modified validation, scoring, scene-mapping, or clip-engine logic.
- If you add, remove, or reorganize packages or top-level directories, verify `atlas/boundaries.yaml` and run `npx --yes @dogfood-lab/atlas@1.28.0 check`.
- Never commit secrets, tokens, credentials, local machine paths, or personal information.
- Do not open public issues for security vulnerabilities; see [SECURITY.md](SECURITY.md) for private reporting instructions.
