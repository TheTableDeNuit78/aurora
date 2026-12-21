import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import { readXtreamSafeRegularFile } from './xtream-safe-file-read';

export interface XtreamBuildFileIdentity {
    readonly bytes: number;
    readonly path: string;
    readonly sha256: string;
}

export interface XtreamBuildPairIdentity {
    readonly javascript: XtreamBuildFileIdentity;
    readonly sourceMap: XtreamBuildFileIdentity;
}

export interface XtreamBenchmarkBuildIdentity {
    readonly electron: {
        readonly databaseWorker: XtreamBuildPairIdentity;
        readonly deferredEvents: XtreamBuildPairIdentity;
        readonly launcher: XtreamBuildPairIdentity;
        readonly main: XtreamBuildPairIdentity;
        readonly playlistRefreshWorker: XtreamBuildPairIdentity;
        readonly preload: XtreamBuildPairIdentity;
    };
    readonly renderer: {
        readonly aggregateSha256: string;
        readonly bytes: number;
        readonly executableJavaScriptCount: number;
        readonly files: readonly XtreamBuildFileIdentity[];
        readonly sourceMapCount: number;
    };
}

const BACKEND_ROOT = 'dist/apps/electron-backend';
const RENDERER_ROOT = 'dist/apps/web';
const ELECTRON_PATHS = {
    databaseWorker: `${BACKEND_ROOT}/workers/database.worker.js`,
    // main.app.js loads this chunk once the window starts loading; most IPC
    // handlers and the database wiring live there.
    deferredEvents: `${BACKEND_ROOT}/deferred-events.js`,
    // main.js only enables the compile cache and requires main.app.js, but
    // it decides startup behavior, so both belong to the identity.
    launcher: `${BACKEND_ROOT}/main.js`,
    main: `${BACKEND_ROOT}/main.app.js`,
    playlistRefreshWorker: `${BACKEND_ROOT}/workers/playlist-refresh.worker.js`,
    preload: `${BACKEND_ROOT}/main.preload.js`,
} as const;

export async function captureXtreamBuildIdentity(
    workspaceRoot: string
): Promise<XtreamBenchmarkBuildIdentity> {
    try {
        if (!isAbsolute(workspaceRoot)) invalid();
        const [
            databaseWorker,
            deferredEvents,
            launcher,
            main,
            playlistRefreshWorker,
            preload,
            renderer,
        ] = await Promise.all([
            readPair(workspaceRoot, ELECTRON_PATHS.databaseWorker),
            readPair(workspaceRoot, ELECTRON_PATHS.deferredEvents),
            readPair(workspaceRoot, ELECTRON_PATHS.launcher),
            readPair(workspaceRoot, ELECTRON_PATHS.main),
            readPair(workspaceRoot, ELECTRON_PATHS.playlistRefreshWorker),
            readPair(workspaceRoot, ELECTRON_PATHS.preload),
            readRenderer(workspaceRoot),
        ]);
        return Object.freeze({
            electron: Object.freeze({
                databaseWorker,
                deferredEvents,
                launcher,
                main,
                playlistRefreshWorker,
                preload,
            }),
            renderer,
        });
    } catch {
        throw new Error('invalid Xtream performance build');
    }
}

export function computeXtreamBuildFilesAggregate(
    files: readonly XtreamBuildFileIdentity[]
): string {
    try {
        const length = Reflect.get(files, 'length') as unknown;
        if (
            !Number.isSafeInteger(length) ||
            Number(length) <= 0 ||
            Number(length) > 10_000
        ) {
            invalid();
        }
        const snapshot = Array.from({ length: Number(length) }, (_, index) => {
            const value = Reflect.get(files, String(index)) as
                XtreamBuildFileIdentity | undefined;
            if (
                !value ||
                !Number.isSafeInteger(value.bytes) ||
                value.bytes < 0 ||
                typeof value.path !== 'string' ||
                value.path.length === 0 ||
                typeof value.sha256 !== 'string' ||
                !/^[a-f0-9]{64}$/u.test(value.sha256)
            ) {
                invalid();
            }
            return [value.path, value.bytes, value.sha256] as const;
        });
        return sha256(Buffer.from(JSON.stringify(snapshot), 'utf8'));
    } catch {
        throw new Error('invalid Xtream build file identity');
    }
}

async function readPair(
    workspaceRoot: string,
    javascriptPath: string
): Promise<XtreamBuildPairIdentity> {
    const [javascript, sourceMap] = await Promise.all([
        readIdentity(workspaceRoot, javascriptPath),
        readIdentity(workspaceRoot, `${javascriptPath}.map`),
    ]);
    return Object.freeze({ javascript, sourceMap });
}

async function readRenderer(
    workspaceRoot: string
): Promise<XtreamBenchmarkBuildIdentity['renderer']> {
    const rendererDirectory = join(workspaceRoot, RENDERER_ROOT);
    const namesBefore = await readRendererNames(rendererDirectory);
    const read = await Promise.all(
        namesBefore.map(async (name) => {
            const path = `${RENDERER_ROOT}/${name}`;
            const { content } = await readXtreamSafeRegularFile(
                join(workspaceRoot, path)
            );
            return {
                identity: identityOf(path, content),
                namesItsSourceMap:
                    name.endsWith('.js') && namesSourceMap(name, content),
            };
        })
    );
    assertRendererPairing(
        namesBefore,
        new Set(
            namesBefore.filter((_, index) => read[index]?.namesItsSourceMap)
        )
    );
    const files = read.map(({ identity }) => identity);
    const namesAfter = await readRendererNames(rendererDirectory);
    if (
        namesAfter.length !== namesBefore.length ||
        namesAfter.some((name, index) => name !== namesBefore[index])
    ) {
        invalid();
    }
    const executableJavaScriptCount = namesBefore.filter((name) =>
        name.endsWith('.js')
    ).length;
    const sourceMapCount = namesBefore.filter((name) =>
        name.endsWith('.js.map')
    ).length;
    const bytes = files.reduce((total, file) => total + file.bytes, 0);
    if (!Number.isSafeInteger(bytes) || bytes <= 0) invalid();
    const frozenFiles = Object.freeze(files);
    return Object.freeze({
        aggregateSha256: computeXtreamBuildFilesAggregate(frozenFiles),
        bytes,
        executableJavaScriptCount,
        files: frozenFiles,
        sourceMapCount,
    });
}

async function readRendererNames(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const relevant = entries.filter(
        (entry) =>
            entry.name === 'index.html' ||
            entry.name.endsWith('.js') ||
            entry.name.endsWith('.js.map')
    );
    if (
        relevant.some((entry) => !entry.isFile()) ||
        relevant.filter((entry) => entry.name === 'index.html').length !== 1
    ) {
        invalid();
    }
    return relevant.map((entry) => entry.name).sort();
}

/**
 * Every renderer chunk that names its source map must ship it, and every map
 * belongs to a chunk that names it. The bundler (rolldown) emits small
 * re-export chunks with no source to map: they name no map and get none
 * (25 of 181 chunks on 30 Nov 2026). They stay in the build identity.
 */
function assertRendererPairing(
    names: readonly string[],
    mapped: ReadonlySet<string>
): void {
    const javascript = names.filter((name) => name.endsWith('.js'));
    const sourceMaps = names.filter((name) => name.endsWith('.js.map'));
    const sourceMapSet = new Set(sourceMaps);
    if (
        javascript.length === 0 ||
        mapped.size === 0 ||
        [...mapped].some((name) => !sourceMapSet.has(`${name}.map`)) ||
        sourceMaps.some((name) => !mapped.has(name.slice(0, -4)))
    ) {
        invalid();
    }
}

function namesSourceMap(name: string, content: Uint8Array): boolean {
    const tail = Buffer.from(
        content.subarray(Math.max(0, content.byteLength - 1_024))
    ).toString('utf8');
    return /\/\/# sourceMappingURL=([^\s]+)\s*$/u.exec(tail)?.[1] ===
        `${name}.map`;
}

async function readIdentity(
    workspaceRoot: string,
    relativePath: string
): Promise<XtreamBuildFileIdentity> {
    const { content } = await readXtreamSafeRegularFile(
        join(workspaceRoot, relativePath)
    );
    return identityOf(relativePath, content);
}

function identityOf(
    relativePath: string,
    content: Uint8Array
): XtreamBuildFileIdentity {
    return Object.freeze({
        bytes: content.byteLength,
        path: relativePath,
        sha256: sha256(content),
    });
}

function sha256(value: Uint8Array): string {
    return createHash('sha256').update(value).digest('hex');
}

function invalid(): never {
    throw new Error('invalid');
}
