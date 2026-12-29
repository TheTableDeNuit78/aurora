/**
 * What Aurora loads before its window (5-LANCEMENT-PAQUETS-APRES-LA-FENETRE-F4,
 * 23 Dec 2026): everything main.ts imports at once is read and run while
 * nothing is on the screen yet. The network client, the database and its
 * native module, and ffmpeg wait for `app/startup/deferred-events.ts`, loaded
 * while the page starts. One import is enough to bring them back — the whole
 * `@iptvnator/shared/database` for one path, the phone's server for its
 * start —, and nothing on the screen would say it. The script read before the
 * page (main.preload.ts) is held the same way.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import * as ts from 'typescript';

const ROOT = resolve(__dirname, '../../..');
const AFTER_THE_WINDOW = [
    'axios',
    'better-sqlite3',
    'drizzle-orm',
    'ffmpeg-static',
];

const { options } = ts.convertCompilerOptionsFromJson(
    ts.readConfigFile(join(ROOT, 'tsconfig.base.json'), ts.sys.readFile).config
        .compilerOptions,
    ROOT
);

/** What a file loads at once: neither its types, nor its `import()`. */
function importsOf(file: string): string[] {
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
        fileName: file,
        compilerOptions: {
            ...options,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ESNext,
        },
    });
    const asked: string[] = [];
    for (const line of ts.createSourceFile(
        file,
        outputText,
        ts.ScriptTarget.ESNext
    ).statements)
        if (
            (ts.isImportDeclaration(line) || ts.isExportDeclaration(line)) &&
            line.moduleSpecifier &&
            ts.isStringLiteral(line.moduleSpecifier)
        )
            asked.push(line.moduleSpecifier.text);
    return asked;
}

/** Every file of ours an entry loads at once, and who asks for each package. */
function loadedAtOnceBy(entry: string) {
    const files = new Set([join(__dirname, entry)]);
    const packages = new Map<string, string>();
    // A Set gives what is added to it while it is read.
    for (const file of files)
        for (const asked of importsOf(file)) {
            const found = ts.resolveModuleName(
                asked,
                file,
                options,
                ts.sys
            ).resolvedModule;
            const from = relative(ROOT, file).replace(/\\/g, '/');
            if (found && !found.isExternalLibraryImport)
                files.add(resolve(found.resolvedFileName));
            else if (/^(\.|@iptvnator\/)/.test(asked))
                throw new Error(`${from} asks for ${asked}: not found`);
            else if (!packages.has(asked)) packages.set(asked, from);
        }
    return { files, packages };
}

const SHARED_INDEX = join(ROOT, 'libs/shared/interfaces/src/index.ts');

describe('what Aurora loads before its window', () => {
    it('holds no network client, no database and no ffmpeg', () => {
        const { files, packages } = loadedAtOnceBy('main.ts');

        // The walk is a real one: it goes through our files to the settings.
        expect(files.size).toBeGreaterThan(40);
        expect(packages.get('electron-conf/main')).toBe(
            'apps/electron-backend/src/app/services/store.service.ts'
        );
        expect(
            [...packages].filter(([name]) =>
                AFTER_THE_WINDOW.some(
                    (late) => name === late || name.startsWith(`${late}/`)
                )
            )
        ).toEqual([]);
    });

    it.each(['build', 'build-e2e'])(
        'has its packages in its own file, two hundred fewer to read (%s)',
        (target) => {
            // 5-LANCEMENT-GAIN-PERDU-AVANT-L-INTRO-F1: loaded after the
            // window, axios and drizzle-orm still held the thread that opens
            // it, file after file. Only what cannot be bundled stays outside:
            // the packages with a native file or a binary, and the settings.
            const { targets } = JSON.parse(
                readFileSync(
                    join(ROOT, 'apps/electron-backend/project.json'),
                    'utf8'
                )
            );

            expect(targets[target].options.externalDependencies).toEqual([
                'better-sqlite3',
                'electron-conf/main',
                'ffmpeg-static',
                'koffi',
            ]);
        }
    );

    it('keeps them in the two files the installed app is made of', () => {
        // Moved by webpack into a third file, they would be missing there: the
        // packaging takes main.app.js and deferred-events.js alone, while every
        // test runs beside the whole build.
        const configure = jest.requireActual<
            (config: object) => { optimization: object }
        >(join(ROOT, 'apps/electron-backend/webpack.config.cjs'));

        expect(
            configure({ optimization: { minimize: false } }).optimization
        ).toEqual({ minimize: false, splitChunks: false });
    });

    it('takes its few names where they are written, not the whole shared library', () => {
        // Its index alone brings 148 files, for a name or two each time.
        const { files } = loadedAtOnceBy('main.ts');

        expect([...files]).not.toContain(SHARED_INDEX);
    });

    it('runs the script of the page on its few names too', () => {
        // 5-LANCEMENT-SCRIPT-AVANT-LA-PAGE-F4: main.preload.ts is read and run
        // before the first line of the page. A few constants brought it the
        // whole index: 174 modules, 557 KB.
        const { files, packages } = loadedAtOnceBy('app/api/main.preload.ts');

        expect([...files]).toContain(
            join(ROOT, 'libs/shared/interfaces/src/lib/ipc-commands.ts')
        );
        expect([...files]).not.toContain(SHARED_INDEX);
        // The page's script has Electron alone at hand.
        expect([...packages.keys()]).toEqual(['electron']);
    });

    it('reads its settings without the schema checker, asked for a schema alone', () => {
        // 5-LANCEMENT-AJV-POUR-RIEN-F4: electron-conf read all of `ajv` before
        // the window, for a schema our settings do not have. Its patch
        // (patches/electron-conf@1.3.0.patch) asks for it when there is one.
        const settings = require.resolve('electron-conf/main');
        const checker = require.resolve('ajv', { paths: [dirname(settings)] });
        const asked = jest.fn(() => jest.requireActual(checker));
        const dir = mkdtempSync(join(tmpdir(), 'aurora-settings-'));
        try {
            jest.isolateModules(() => {
                jest.doMock('electron', () => ({}));
                jest.doMock(checker, asked);
                const { Conf } =
                    jest.requireActual<typeof import('electron-conf/main')>(
                        settings
                    );
                new Conf({ dir }).set('width', 'wide');
                expect(new Conf({ dir }).get('width')).toBe('wide');
                expect(asked).not.toHaveBeenCalled();

                const properties = { width: { type: 'number' } };
                const schema = { type: 'object', properties } as never;
                expect(() => new Conf({ dir, schema })).toThrow(
                    'Config schema violation: /width must be number'
                );
                expect(asked).toHaveBeenCalledTimes(1);
            });
        } finally {
            jest.dontMock('electron').dontMock(checker);
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
