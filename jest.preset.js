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
    ...cacheDirectory,
    coverageReporters,
    collectCoverageFrom,
};
