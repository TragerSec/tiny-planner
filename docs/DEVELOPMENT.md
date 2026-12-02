# Development notes

Use Node.js 22+ and the committed lockfile. No Node runtime is needed inside Obsidian.

```sh
npm ci --ignore-scripts
npm ci --prefix tools/obsidian-lint --ignore-scripts
npm run check
npm run package
```

`npm run verify:build` compares the local `main.js` against a fresh build without rewriting it. Run it after `npm run build` or `npm run check`. The generated bundle is a release asset.

`npm run validate:release` checks manifest/package/lockfile versions, the compatibility map and optional release tag. The 1.1.0 metadata is already set. Use the version script only when preparing a later release.

The production bundle externally imports only `obsidian`. Keep the guarded engine in `vendor/rrule`; do not replace its import with the unguarded npm entry. Dependency notices are included in the bundle banner. The npm package remains pinned for provenance.

## Rendered checks and screenshots

```sh
npx --no-install playwright install chromium
npm run test:browser
npm run screenshots
```

`npm run test:browser` runs the workspace, calendar and design suites in Chromium with mock Obsidian APIs. They cover pages, forms, settings, keyboard actions and responsive layouts. `npm run screenshots` generates optional previews using fictional notes in `docs/images/`. Test the plugin in Obsidian separately using [the manual QA checklist](OBSIDIAN-QA.md).

The static server serves the local bundle and styles only. Browser checks record served SHA-256 hashes for archive comparison. Preview data stays in the browser's in-memory mock vault and is never copied into the user's vault.

Set `TP_SKIP_SCREENSHOTS=1` to omit optional full-page diagnostic captures in `tests/ui.cjs` when the container compositor stalls; behavior assertions still run. Both GitHub jobs have a 20-minute upper bound.

## Linux containers without /proc

The optional runner compensates for the missing `/proc/self/exe` by returning the explicitly supplied Chromium path for that exact readlink query. Other readlink calls are delegated unchanged. The adapter belongs to the test harness, is built inside `.test-build/` and is not a plugin runtime asset. It requires Linux, gcc and a local Chromium executable.

```sh
TP_CHROMIUM_EXECUTABLE=/absolute/path/to/chromium npm run test:browser:container
TP_CHROMIUM_EXECUTABLE=/absolute/path/to/chromium node scripts/browser-container.mjs tests/previews.cjs
```

Ordinary desktop/CI environments should use the standard commands instead.

## GitHub Actions

The Checks workflow runs on branch pushes, pull requests and release tags. It validates metadata, audits dependencies, verifies registry signatures, runs the Obsidian linter and exercises the production bundle in Node.js and Chromium. Use the same Node.js version locally via `.nvmrc`.

The Release workflow expects a tag matching the manifest and write permission for its generated `GITHUB_TOKEN`. It calls Checks, rebuilds from the same commit, verifies the release files against the tested assets' checksums, and attests them before publication. The runner's GitHub CLI publishes the three files separately. Retries can finish drafts and verify the assets of existing published releases.

Update CHANGELOG and RELEASE_NOTES before creating the next tag.

## Large-fixture measurements

`npm run test:perf` generates 50,000 local fixture notes (5,000 planner tasks), exercises repository load and recurrence selectors, and measures representative DOM rendering in jsdom. Generated notes and results live in `.perf-work/`; exclude that directory from archives and version control. Measurements are optional development evidence and are not included in the release source archive. These are container/Node measurements, not real Obsidian/device benchmarks.

`npm run test:perf -- dom` measures calendar renders with 100, 500 and 5,000 entries on one date and reports the number of rendered nodes.

## Official Obsidian lint

`npm run lint:obsidian` runs the full official `eslint-plugin-obsidianmd` recommended configuration on first-party TypeScript with zero warnings allowed. The plugin name is configured as a brand for sentence-case checking. Upstream declarations have a separate no-explicit-any check and exact provenance tests. The tools have their own pinned lockfile and are installed with `npm ci --prefix tools/obsidian-lint --ignore-scripts`; the shared Checks workflow installs and audits them before `check`. Their pinned moment override removes the known advisory in the lint toolchain.

Three narrow CSS `!important` declarations are intentional: normal specificity cannot override a theme declaring the same properties important. Browser tests exercise that case. All column gaps use the Grid/Flex `gap` shorthand, and expanded card state uses `.tp-card-expanded`, without `:has`.


### Usability preview checks and packaging

The design audit captures calendar, task and goal screenshots at 320 and 1440 px in both themes and languages. To compare builds on the same Chromium version and with the same fonts, run `node tests/design-audit.cjs` with `TP_VISUAL_OUTPUT` pointing to a reference directory. The first run can use `TP_VISUAL_BUILD_DIR` to serve an earlier bundle and stylesheet. Run again against the current build with `TP_VISUAL_BASELINE` pointing to the reference directory and a separate output path.

`npm run package:source` creates `dist/Tiny-Planner-source.zip`. Run `npm run package` for a local install bundle. The dependency-free packer uses explicit source roots/extensions, automatically includes new source/test modules, rejects source symlinks, fixes ZIP metadata and includes per-file checksums. It excludes the generated bundle, node_modules, logs, personal vaults and generated screenshots.

The container runner accepts ui, usability, theme-matrix and mobile suites individually. It requires an existing Chromium executable; the compatibility adapter is test-only. Native Obsidian/device QA remains a manual check in docs/OBSIDIAN-QA.md.


## Design review regression suite

`node tests/design-audit.cjs` checks pages, sixteen form variants and settings in RU/EN and in the light and dark themes. It checks 320, 600, 1100 and 1440 px at 115% UI scale. It tests horizontal overflow, clipped controls, accessible names, long results near modal footers, payment-row alignment and checklist controls under simulated theme overrides.

Run `node scripts/performance.mjs search` for the focused search benchmark: 1,000 tasks, 100 historical results each and 20 successive queries, five samples. The default performance command still includes the larger vault benchmark.

Internal screenshots and JSON evidence are written under `.test-build`, excluded from source packages. The browser suites use a local Obsidian API adapter; they do not replace native application and device checks.
