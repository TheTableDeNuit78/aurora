import { existsSync, writeFileSync } from 'node:fs';
import {
    runtimeCoveragePlugins,
    withRuntimeCoverage,
} from '@iptvnator/shared/testing/runtime-coverage';

type Counters = Record<string, Record<string, unknown>>;
const jestGlobal = globalThis as typeof globalThis & {
    __coverage__?: Counters;
    __COLLECTS_COVERAGE__?: boolean;
};

const covered = (path: string, hits: number) => ({
    [path]: {
        path,
        statementMap: {
            0: { start: { line: 1, column: 0 }, end: { line: 1, column: 9 } },
        },
        fnMap: {},
        branchMap: {},
        s: { 0: hits },
        f: {},
        b: {},
    },
});

describe('runtime coverage of subprocess and browser tests', () => {
    const collects = jestGlobal.__COLLECTS_COVERAGE__;
    const counters = jestGlobal.__coverage__;

    beforeEach(() => {
        delete jestGlobal.__coverage__;
    });

    afterEach(() => {
        jestGlobal.__COLLECTS_COVERAGE__ = collects;
        if (counters) jestGlobal.__coverage__ = counters;
        else delete jestGlobal.__coverage__;
    });

    it('is told by the Jest preset whether the run collects coverage', () => {
        expect(typeof collects).toBe('boolean');
    });

    it('instruments nothing without --coverage, in a directory of its own', async () => {
        jestGlobal.__COLLECTS_COVERAGE__ = false;
        let used = '';

        const result = await withRuntimeCoverage(
            ({ directory, coverageFile }) => {
                used = directory;
                expect(existsSync(directory)).toBe(true);
                expect(coverageFile).toBeUndefined();
                expect(runtimeCoveragePlugins(/./, coverageFile)).toEqual([]);
                return 'ran';
            }
        );

        expect(result).toBe('ran');
        expect(existsSync(used)).toBe(false);
        expect(jestGlobal.__coverage__).toBeUndefined();
    });

    it.each([true, undefined])(
        'hands the real counters back to Jest when told %s',
        async (told) => {
            jestGlobal.__COLLECTS_COVERAGE__ = told;

            await withRuntimeCoverage(({ coverageFile }) => {
                expect(runtimeCoveragePlugins(/./, coverageFile)).toHaveLength(
                    1
                );
                writeFileSync(
                    String(coverageFile),
                    JSON.stringify(covered('/synthetic/store.ts', 3))
                );
            });

            expect(
                jestGlobal.__coverage__?.['/synthetic/store.ts']
            ).toMatchObject({ s: { 0: 3 } });
        }
    );

    it('adds to the counters Jest already holds, in the same object', async () => {
        jestGlobal.__COLLECTS_COVERAGE__ = true;
        jestGlobal.__coverage__ = covered('/synthetic/store.ts', 2);
        const held = jestGlobal.__coverage__['/synthetic/store.ts'];

        await withRuntimeCoverage(({ coverageFile }) =>
            writeFileSync(
                String(coverageFile),
                JSON.stringify(covered('/synthetic/store.ts', 3))
            )
        );

        expect(jestGlobal.__coverage__['/synthetic/store.ts']).toBe(held);
        expect(held).toMatchObject({ s: { 0: 5 } });
    });

    it('fails a covered run that reports nothing', async () => {
        jestGlobal.__COLLECTS_COVERAGE__ = true;

        await expect(withRuntimeCoverage(() => 'silent')).rejects.toThrow(
            /ENOENT/
        );
    });
});
