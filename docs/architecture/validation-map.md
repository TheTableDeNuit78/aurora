# Validation Map

This map records the lowest-cost validation commands agents should reach for
before broad CI-sized runs.

## Discovery

```bash
pnpm nx show projects --withTarget test
pnpm nx show projects --withTarget lint
pnpm nx show projects --withTarget e2e
```

> **No CI here** (C571, 18 Dec 2026): IPTVnator's GitHub workflows left the
> repository. The same commands run locally before each commit; "CI" below is where
> IPTVnator ran them.

## Unit And Type Checks

| Area                                                             | Command                                                                                                                                                                                   |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Angular renderer entry points                                    | `pnpm run typecheck:web`                                                                                                                                                                  |
| Electron main process entry points                               | `pnpm run typecheck:backend`                                                                                                                                                              |
| Mock servers (Xtream, Stalker)                                   | `pnpm run typecheck:mock`                                                                                                                                                                 |
| Spec programs (Jest, perf harness)                               | `pnpm run typecheck:spec`                                                                                                                                                                 |
| Full unit suite (all projects)                                   | `pnpm run test:unit:ci`                                                                                                                                                                   |
| EPG data access                                                  | `pnpm nx test epg-data-access`                                                                                                                                                            |
| Workspace shell utilities                                        | `pnpm nx test workspace-shell-util`                                                                                                                                                       |
| Shared SQLite schema/connection                                  | `pnpm nx test database`                                                                                                                                                                   |
| TV runtime, providers, local storage and LG/Tizen package inputs | `corepack pnpm nx test tv`, `corepack pnpm nx run tv:verify-build` and `corepack pnpm nx e2e tv-e2e`; Samsung hardware/signing: [Tizen acceptance](../development/tv-tizen-validation.md) |
| Packaging metadata                                               | `pnpm nx test packaging`                                                                                                                                                                  |

`typecheck:spec` (`tools/typecheck/spec-typecheck.mjs`) runs `tsc --noEmit`
over every `tsconfig.spec.json` under `apps/`, `libs/` and `tools/`, a few
programs at a time (`--concurrency=N` or `SPEC_TYPECHECK_CONCURRENCY`; a
positional argument filters by path), and fails on any diagnostic. ts-jest
transpiles with `isolatedModules`, and `tsx` and Playwright strip types without
checking them, so this is the only check that catches a spec or harness file
whose types drifted from the code it exercises. CI runs it in the
`unit-and-typecheck` job after `typecheck:ci`. Conventions the gate relies on:

- Spec tsconfigs use `module: preserve` with `moduleResolution: bundler`, the
  same as the library's own `tsconfig.json`; ts-jest forces CommonJS emit
  outside ESM mode, so the setting only affects type-checking, and `node10`
  resolution cannot see Angular's `exports`-only secondary entry points.
- Each spec program keeps `global.d.ts` in `files` so `window.electron` and the
  other ambient declarations resolve. A config that sets `files` lists
  `../../global.d.ts` again; one that does not inherits it from
  `tsconfig.base.json`.
- Libraries tested through `tools/testing/run-web-esm-lib-tests.mjs` are
  type-checked by `apps/web/tsconfig.spec.json`, the config
  `jest.web-esm.workspace.ts` hands to ts-jest; add a new ESM-tested library's
  spec globs there. `apps/web/src/jest-esm.d.ts` types `jest.unstable_mockModule`.
- `apps/electron-backend-e2e/tsconfig.spec.json` type-checks the performance
  harness, which `test-performance-harness` (`tsx --test`) and the journeys'
  Playwright runs execute without type checking. Besides `module` and
  `moduleResolution` it sets `target: es2022` and `lib: ["es2022", "dom"]`,
  because the project's `commonjs` module and the base `es2015` target reject
  the harness's `import.meta`, BigInt literals and ES2022 library names. It
  also sets `types: ["node"]`: the specs import `describe` and `it` from
  `node:test`, so a Jest or Mocha global fails the check. Its `include` covers
  the whole project (`src/**/*.ts` and the root Playwright configs): the
  journey harness, the benchmark harness and its specs, and the Electron E2E
  specs, with no baseline or ignore list.
- Type test doubles instead of casting to `any`: `jest.Mocked<T>`,
  `InstanceType<typeof SomeStore>` for signal stores, and
  `Object.defineProperty` or a writable mapped type for read-only capability
  flags.

## Lint

```bash
pnpm run lint                 # nx run-many --target=lint --all
pnpm nx lint <project>        # single project
```

Lint enforces `@nx/enforce-module-boundaries` (scope/domain/type tag
constraints), the legacy bare-alias ban, and the `max-lines` file-size rule
(hard maximum 400 lines for production TypeScript, 1200 for tests; blank lines
and comments are not counted). The limits live in
`tools/eslint/max-lines-config.mjs`, which both `eslint.config.mjs` and the
generator import. Files that predate the `max-lines` rule are baselined in
`tools/eslint/max-lines-baseline.mjs`; after splitting a baselined file below
the limit, regenerate the list with
`node tools/eslint/generate-max-lines-baseline.mjs`. Never add new files to
the baseline.

## Coverage

Aurora has no coverage tiers, policy file or ratchet. IPTVnator's
`tools/coverage` scripts and the `coverage:*` package scripts only fed its CI,
which left the repository (C571); nothing else called them, and their own
tests could not pass on Windows (`junit-reporting.test.mjs`: `spawn pnpm
ENOENT`). They were removed on 18 Dec 2026 with the three packages only they
imported (`jest-junit`, `istanbul-lib-report`, `istanbul-reports`).
`tools/testing/aurora-without-coverage-tools.test.mjs` fails if any of it
comes back; `pnpm run removed:test` runs it.

Jest's own coverage settings are untouched: each project `jest.config` keeps
its `coverageDirectory` under `coverage/<projectRoot>/`, and the `test`
target's `ci` configuration in `nx.json` still sets `coverage: true`.

Spec `tsconfig`s set `isolatedModules: true`, so ts-jest transpiles files one
at a time instead of type-checking each through a language service (the web
configs already ran with `diagnostics: false`); `isolatedModules`-incompatible
syntax such as a type re-export without `export type` still fails at load
time, and spec type errors are caught by `typecheck:spec` (see Unit And Type
Checks).

The activity SQLite and real Chromium contracts return their actual runtime
counters through `@iptvnator/shared/testing/runtime-coverage`. Esbuild instruments
selected original TypeScript files before bundling; paths and locations remain
source-based. SQLite writes counters on subprocess exit. Browser tests capture
all pages before reload/close and merge their counters before writing the report.
The parent merges those reports into Jest without replacing objects cached by
existing instrumentation. Missing reports fail the test; assertion failures still
propagate. The helper never creates synthetic hits or changes coverage thresholds.
Only a run started with `--coverage` instruments: `jest.preset.js` tells the helper
through the `__COLLECTS_COVERAGE__` global, and any other run builds the same bundles
as they are, without loading Istanbul.

Some `electron-backend` and `database` specs run SQLite code in the Electron
binary under `ELECTRON_RUN_AS_NODE`, resolving it with `require('electron')`.
pnpm does not run Electron's postinstall (`electron` is deliberately absent from
`onlyBuiltDependencies`, see [workspace shell](workspace-shell.md)), so the
first `require` downloads and extracts the binary. With projects and Jest
workers in parallel, one process can exec it while another is still extracting
it.
`tools/testing/electron/ensure-electron-binary.mjs` downloads the binary once
and fails unless it runs and reports the pinned version. In a fresh worktree,
run it before starting several of these specs at once.
The `database:test`, `electron-backend:test` and `packaging:test` targets
share the non-cached `electron-test-tools:ensure-electron-binary` dependency.
Nx runs it once before these tests in a task graph, including in the full
workspace test run. For a filtered selection known to run under Node alone,
use `pnpm nx test database --excludeTaskDependencies --testPathPatterns=path-utils`.
Leave the dependency enabled for the full suites and for specs that spawn
Electron.

## E2E

| Area                  | Command                                                                |
| --------------------- | ---------------------------------------------------------------------- |
| Web app browser flows | `pnpm nx run web-e2e:e2e -- --project=chromium`                        |
| Electron flows        | `pnpm nx run electron-backend-e2e:e2e`                                 |
| Desktop-hosted server | `pnpm nx run electron-backend-e2e:hosted-server`                       |
| VOD multi-source      | `pnpm nx run electron-backend-e2e:e2e-ci--src/vod-multi-source.e2e.ts` |

The Windows hosted server job runs the dedicated Electron target. It checks
that the server's instance ID matches the one in its dedicated SQLite database
after restarting the desktop with an active source profile.

Use atomized E2E targets when available, for example
`pnpm nx run web-e2e:e2e-ci--src/xtream.e2e.ts`.

After changing a Playwright config's `webServer` list, `nx.json` target
defaults or an E2E project's dependencies, run
`pnpm run e2e:task-graphs:validate`. It builds every Playwright target's task
graph with and without `CI` and fails on the graphs Nx refuses to run; CI runs
it in the `unit-and-typecheck` job. See
[Xtream mock Playwright integration](xtream-mock-server.md#playwright-integration).

Inside `expect.poll`, read a changing list in one DOM snapshot
(`allTextContents()` or `evaluateAll()`, as in
`apps/electron-backend-e2e/src/sidebar-categories.e2e-support.ts`), not by
looping over `count()` with per-row `nth(index)` reads. Those reads auto-wait,
so a row removed mid-loop hangs the predicate until the poll times out instead
of letting it retry.

Chromium drops a scroll key pressed in the frame or two after the previous
smooth scroll lands but before Blink handles its finish, so the final
`scrollTop` is not a safe point for the next scroll input. Electron specs press
scroll keys through `pressScrollKey` in
`apps/electron-backend-e2e/src/keyboard-scroll.ts`, which waits for
`scrollend`; web specs call `waitForScrollIdle` from
`apps/web-e2e/src/e2e-helpers.ts` before the next key.

Playwright coverage is measured semantically by tags and critical journeys, not
by a source-line percentage. E2E reports should use tags such as `@critical`,
`@electron`, `@web`, `@xtream`, `@stalker`, `@m3u`, `@search`, `@epg`,
`@persistence`, `@settings`, `@pwa`, and `@self-hosted`.

The `electron-backend-e2e:e2e` target owns its `electron-backend:build-e2e`
dependency, including the renderer assets: it needs no separate production
build.

The shared Electron launcher waits for Playwright's first window and selects a
non-DevTools URL, including a later renderer when DevTools appears first.
It then waits for the app root, visible rail, fonts and finite rail entrance
animations, without a fixed startup sleep. Visibility comes first because
source inventory loading can hide the workspace. `electron-app-readiness.e2e.ts`
covers this delayed startup gate and animation completion. A visible startup
failure alert is also ready for tests: failed migration/recovery scenarios need
the Electron bridge while the workspace stays hidden. Window-selection and
process-lifecycle regression tests run once per OS before the E2E suite.
Every test still owns its temporary profile, and restarts still confirm the
previous process exited before relaunching.

## I18n

```bash
pnpm run i18n:validate          # checker unit tests, then the check (CI)
pnpm run i18n:check             # the check only: locale drift, key usage, then unused texts
pnpm run i18n:usage             # key usage only
pnpm run i18n:unused            # texts no code shows only
pnpm run i18n:duplicates        # report: one English string, diverging translations
pnpm run i18n:baseline:update   # deliberate: rewrite the English-identical baseline
```

The i18n check is non-mutating. It compares every locale file in
`apps/web/src/assets/i18n/` against `en.json` and fails on missing or extra keys,
empty/non-string values, changed interpolation placeholders (including their
multiplicity), or changed inline HTML. The baseline never exempts these errors.
It also fails on a locale value that is identical to English unless
`tools/i18n/identical-en-baseline.json` records that exact English text for the
same locale and key. The baseline holds values that are legitimately the same
in a language (brand and technical names, language autonyms, loanwords such as
"PIN") and the untranslated debt that existed when the guard was added, so new
keys must ship translated. An entry stops covering its key once the English
text changes, so copying reworded English into a locale fails as well.

Baseline entries that are no longer English-identical (translated, removed, or
reworded) are reported but do not fail. `pnpm run i18n:baseline:update`
rewrites the baseline from the current locale files, dropping those entries
and printing every added one; it writes nothing while any locale is unreadable
or has missing or extra keys. Run it only after translating, or for a value
that is legitimately identical in that language; review the diff, and never
run it in CI. A new locale starts with no baseline entries, so it has to
record its legitimate identical values the same way.
`node tools/i18n/check-drift.mjs --fail-on-identical` ignores the baseline for
a full translation audit.

A placeholder or inline-HTML difference that a person accepted is recorded in
`tools/i18n/reviewed-differences.json` with the exact English text, the exact
translation and the reason. The check lets that pair through (`reviewed=N`),
fails again as soon as either text changes, and reports an entry that no
longer matches. Nothing writes that file; entries are added by hand, with the
change that needs them.

The usage check (`tools/i18n/check-usage.mjs`) fails on a key that renderer
code uses but `en.json` lacks, because ngx-translate shows such a key raw. It
reads production `.ts` and `.html` files under `apps/web/src` and `libs`,
without comments, and treats as a
use: a quoted key before `| translate`, or a ternary or fallback branch of a
parenthesised operand before it; the first argument of `instant`, `get`
or `stream` on a translate service, or of a function named like `translate*`,
`marker` or `t`; and a dotted upper-case literal in an `en.json` namespace,
which may also name a group of keys that code completes. The static prefix of
a template literal such as `` `EPG.DIALOG.${name}` `` must name a group. Keys
built entirely at runtime are not checked. CI runs `pnpm run i18n:validate` in
the unit test job.

The unused check (`tools/i18n/check-unused.mjs`) is the reverse: it fails on a
text of `en.json` that no production code can show. It also reads
`apps/electron-backend/src`, whose dialogs take their texts by property. A key
is used when the code writes it whole or in pieces that fit together (a start
and the words that fill it, a group and its tails); in doubt, it is used. A text
kept on purpose is named in `KEPT_KEYS` with the reason. The
[i18n tool notes](../../tools/i18n/README.md#workflow) say what to do with a
text it names.

`pnpm run i18n:duplicates` (`tools/i18n/check-duplicates.mjs`) is a report,
not a gate: it lists English strings defined under several keys that a locale
translates differently. Align drifted wording in the locale files; a group may
stay when context needs another grammatical form. `--max <n>` makes it fail
above n groups.

## Performance

```bash
pnpm nx build web
pnpm run perf:initial-bytes         # breakdown only
pnpm run perf:initial-bytes:check   # measure, then compare with the committed baseline
pnpm nx test performance-tools
pnpm run perf:journeys              # J1 launch, J2 open-source and J3 playback journeys, one dist/performance/journeys/<timestamp>/summary.json
pnpm nx run electron-backend-e2e:journeys-large-library   # J1 on the large-library profile (launch-large); skipped by perf:journeys unless IPTVNATOR_JOURNEY_LARGE_LIBRARY=1
pnpm nx run electron-backend-e2e:large-library-profile    # build or find that profile (cached by content hash under node_modules/.cache)
pnpm run perf:compositing           # tile memory and composited layers per route, dist/performance/compositing/<timestamp>/summary.json
```

`perf:initial-bytes` reads the built `dist/apps/web/index.html` and sums the
bytes on the initial path (the J1 counter `renderer.initialBytes`), then
those the home page needs on top of it (`renderer.homeBytes`).
`perf:initial-bytes:check` then fails if a value exceeds
`tools/performance/journey-baselines.json`; baselines only move down.
`perf:journeys` builds the `electron-performance` configuration and runs every
journey spec against the Xtream mock: J1 launch, then J2 open-source (a
second set of launches, each followed by the click on the portal card), both
written to the same summary file. The large-library variant of J1
(`launch-large`, a generated profile of 182 sources and 2.4M catalog rows)
skips itself unless `IPTVNATOR_JOURNEY_LARGE_LIBRARY=1`, which the
`journeys-large-library` target sets. Its probe specs run with
`pnpm nx run electron-backend-e2e:test-performance-harness`. `tsx` runs them
without type checking; `pnpm run typecheck:spec electron-backend-e2e` checks
the whole project, those specs included (see Unit And Type Checks). The
`electron-backend-e2e` command targets call `tsx` and `playwright` directly,
not through `pnpm exec`: under `pnpm nx`, a nested `pnpm exec` can run from the
workspace root instead of the target `cwd` and miss cwd-relative specs, globs
and configs. The contract, what
counts and how to add a counter or a journey are in the
[performance journeys](performance-journeys.md) document. `perf:compositing`
measures tile memory and composited layers on the artwork-heavy routes; the
deterministic guard is `compositing.e2e.ts` in the Electron E2E suite
([compositing budget](performance-journeys.md#compositing-budget)).

## Logging

Runtime playback and EPG debug logs should use the existing logger or trace
helpers instead of unconditional `console.log`.

## Test impact and completion

Before finishing a feature, bug fix, data-flow or UI workflow change, identify
the affected projects and choose unit, integration, E2E, build, lint and manual
checks. Bug fixes normally include regression coverage that fails before the
fix. If automation is impractical, explain why and report the strongest manual
validation. Update fixtures, mocks, routes and E2E flows when behavior changes.
Prefer extending the closest existing suite to introducing a parallel suite.

Run targeted unit checks first, then affected E2E for workflows, routing,
persistence, playback, portals, settings or import flows. Electron IPC, SQLite,
packaged runtime, native files and Electron-only routes require
Electron E2E where available, otherwise CDP/manual verification using the
[debugging guide](../development/electron-debugging.md). Prefer atomized E2E
targets before broad suites. Final reports name tests changed, commands/results,
and skipped validation with reasons. Docs-only changes need Markdown validation,
not app unit/E2E. Tooling validation still requires its own focused tests.

## Agent guidance checks

`pnpm run agents:validate` checks root instruction budgets/imports and guidance
navigation links/anchors. `pnpm run skills:validate` checks skill frontmatter,
length, paths and Claude symlinks. Both tooling suites run through
`pnpm nx test repository-skills`; syntax checks use
`pnpm nx lint repository-skills`. The CI guidance check runs regardless of the
Nx affected set. Semantic preservation of moved contracts is a review task;
link validation alone cannot prove it.
