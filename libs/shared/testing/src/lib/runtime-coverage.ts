import { createRequire } from 'node:module';
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import type { Plugin } from 'esbuild';

type CoverageData = Record<string, Record<string, unknown>>;
type JestGlobal = typeof globalThis & {
    __coverage__?: CoverageData;
    __COLLECTS_COVERAGE__?: boolean;
};
const coverageRequire = createRequire(resolve(process.cwd(), 'package.json'));

// Both Istanbul packages load on first use: the instrumenter brings Babel,
// 360 ms that a run without --coverage has no use for.
function createCoverageMap(data: unknown): {
    merge(data: unknown): void;
    toJSON(): CoverageData;
} {
    return coverageRequire('istanbul-lib-coverage').createCoverageMap(data);
}

function createInstrumenter(options: unknown): {
    instrumentSync(code: string, filename: string): string;
} {
    return coverageRequire('istanbul-lib-instrument').createInstrumenter(
        options
    );
}

/**
 * Instrument original TypeScript so subprocess/browser hits retain source
 * locations. Without a coverage file to report to, nothing is instrumented.
 */
export function runtimeCoveragePlugins(
    include: RegExp,
    coverageFile: string | undefined
): Plugin[] {
    if (!coverageFile) return [];
    const plugin: Plugin = {
        name: 'original-runtime-coverage',
        setup(build) {
            build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
                if (
                    !path.startsWith(resolve('libs') + sep) ||
                    basename(path) === 'index.ts' ||
                    !include.test(path)
                )
                    return;
                const instrumenter = createInstrumenter({
                    parserPlugins: ['typescript'],
                    esModules: true,
                    compact: false,
                });
                return {
                    contents: instrumenter.instrumentSync(
                        readFileSync(path, 'utf8'),
                        path
                    ),
                    loader: 'ts',
                    resolveDir: dirname(path),
                };
            });
        },
    };
    return [plugin];
}

export function writeRuntimeCoverage(
    file: string | undefined,
    snapshots: unknown[]
): void {
    if (!file) return;
    const merged = createCoverageMap({});
    for (const snapshot of snapshots) merged.merge(snapshot);
    writeFileSync(file, JSON.stringify(merged.toJSON()));
}

/**
 * Give the run a directory of its own and, when Jest collects coverage, the
 * file its real runtime counters go to; a missing report fails the covered
 * test. jest.preset.js says whether Jest collects coverage: the presence of
 * __coverage__ does not, it only appears once an instrumented file loads, and
 * these specs load none. Where nothing says so, the counters are kept.
 */
export async function withRuntimeCoverage<T>(
    run: (workspace: {
        directory: string;
        coverageFile: string | undefined;
    }) => T | Promise<T>
): Promise<T> {
    const global = globalThis as JestGlobal;
    mkdirSync(resolve('tmp'), { recursive: true });
    const directory = mkdtempSync(resolve('tmp/runtime-coverage-'));
    try {
        if (global.__COLLECTS_COVERAGE__ === false)
            return await run({ directory, coverageFile: undefined });
        const coverageFile = join(directory, 'coverage.json');
        const result = await run({ directory, coverageFile });
        const counters = (global.__coverage__ ??= {});
        const merged = createCoverageMap(counters);
        merged.merge(JSON.parse(readFileSync(coverageFile, 'utf8')));
        // Keep objects cached by Jest's instrumented functions alive.
        const report = JSON.parse(
            JSON.stringify(merged.toJSON())
        ) as CoverageData;
        for (const [path, entry] of Object.entries(report)) {
            if (counters[path]) Object.assign(counters[path], entry);
            else counters[path] = entry;
        }
        return result;
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
}
