/**
 * What Aurora loads before its window (5-LANCEMENT-PAQUETS-APRES-LA-FENETRE-F4,
 * 23 Dec 2026): everything main.ts imports at once is read and run while
 * nothing is on the screen yet. The network client, the database and its
 * native module, and ffmpeg wait for `app/startup/deferred-events.ts`, loaded
 * while the page starts. One import is enough to bring them back — the whole
 * `@iptvnator/shared/database` for one path, the phone's server for its
 * start —, and nothing on the screen would say it.
 */
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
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

/** Every file of ours main.ts loads at once, and who asks for each package. */
function loadedBeforeTheWindow() {
    const files = new Set([join(__dirname, 'main.ts')]);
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

describe('what Aurora loads before its window', () => {
    it('holds no network client, no database and no ffmpeg', () => {
        const { files, packages } = loadedBeforeTheWindow();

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

    it('takes its few names where they are written, not the whole shared library', () => {
        // Its index alone brings 148 files, for a name or two each time.
        const { files } = loadedBeforeTheWindow();

        expect([...files]).not.toContain(
            join(ROOT, 'libs/shared/interfaces/src/index.ts')
        );
    });
});
