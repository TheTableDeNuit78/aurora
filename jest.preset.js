const path = require('node:path');
const nxPreset = require('@nx/jest/preset').default;

const coverageReporters = ['json', 'json-summary', 'lcovonly', 'text-summary'];

const collectCoverageFrom = [
    'src/**/*.{ts,js,mjs,html}',
    '!src/**/*.{spec,test}.ts',
    '!src/**/test-setup.ts',
    '!src/**/test-stubs/**',
    '!src/**/*.generated.*',
    '!src/**/environments/**',
    '!src/**/index.ts',
];

// A test cannot see by itself whether its run was started with --coverage.
// The runtime-coverage helper of libs/shared/testing reads this global, and
// instruments its subprocess and browser bundles only then.
const collectsCoverage = process.argv.some((arg) =>
    /^--(collect-?)?coverage(=true)?$/i.test(arg)
);

// CI points every Jest run at one directory (JEST_CACHE_DIRECTORY) so the
// transform cache can be persisted between workflow runs; unset, Jest keeps
// its default per-user temp directory.
const cacheDirectory = process.env.JEST_CACHE_DIRECTORY
    ? { cacheDirectory: process.env.JEST_CACHE_DIRECTORY }
    : {};

module.exports = {
    ...nxPreset,
    // jsdom, whose fake timers yield through setImmediate, not a real
    // setTimeout(0) (see the file). A project's `testEnvironment: 'node'`
    // still wins.
    testEnvironment: path.join(
        __dirname,
        'tools/testing/jsdom-native-yield.environment.cjs'
    ),
    // The environments of tools/testing go to Jest as they are, ahead of
    // nx's ts-jest transform: compiled by it, they left every component spec
    // with templateUrl unresolved (see tools/testing/as-is.transform.cjs).
    // A project's own transform comes first and must not match .cjs.
    transform: {
        [String.raw`[\\/]tools[\\/]testing[\\/][^\\/]+\.environment\.cjs$`]:
            path.join(__dirname, 'tools/testing/as-is.transform.cjs'),
        ...nxPreset.transform,
    },
    // The same headroom as jest.web-esm.workspace.ts, which says why: Angular
    // compiles a screen's templates the first time it shows, inside the first
    // test's own time. The heaviest take 1.3 and 1.9 s of it on a dev PC, and
    // more than Jest's 5 s on a slow or loaded machine, with no defect behind.
    testTimeout: 15_000,
    ...cacheDirectory,
    globals: { ...nxPreset.globals, __COLLECTS_COVERAGE__: collectsCoverage },
    coverageReporters,
    collectCoverageFrom,
};
