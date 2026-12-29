import type { App } from 'electron';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ErrorJournal } from './error-journal';
import { installErrorJournal } from './error-journal-install';

/**
 * Installed once, as in the app: its listeners stay on the console and on the
 * process, so every case reads the same journal — but the last one, which
 * closes its own: a closed journal hears nothing more, whatever the order.
 */
describe('installErrorJournal (IDEE-199)', () => {
    const consoleBefore = { error: console.error, warn: console.warn };
    const heard: unknown[][] = [];
    let folder: string;
    let app: EventEmitter & Pick<App, 'getPath' | 'getVersion'>;
    let journal: ErrorJournal;

    const newFolder = () => mkdtempSync(join(tmpdir(), 'aurora-journal-'));
    const appOf = (profile: string): typeof app =>
        Object.assign(new EventEmitter(), {
            getPath: () => profile,
            getVersion: () => '1.4.0',
        });

    beforeAll(() => {
        folder = newFolder();
        console.error = (...args: unknown[]) => void heard.push(args);
        console.warn = (...args: unknown[]) => void heard.push(args);
        app = appOf(folder);
        journal = installErrorJournal(app as unknown as App);
    });

    afterAll(() => {
        Object.assign(console, consoleBefore);
        process.removeAllListeners('uncaughtExceptionMonitor');
        process.removeAllListeners('worker');
        rmSync(folder, { recursive: true, force: true });
    });

    const last = async () => (await journal.lastLines()).slice(-1)[0];
    const written = (profile = folder) =>
        readFileSync(join(profile, 'journal-des-erreurs.log'), 'utf8');

    it('is installed once', () => {
        expect(installErrorJournal(app as unknown as App)).toBe(journal);
    });

    it('hears the console of the PC, which still says it as it was', async () => {
        const film = { title: 'Les Évadés', status: 403 };
        console.error('Portal refused', film);
        expect(heard).toEqual([['Portal refused', film]]);
        expect(await last()).toMatch(
            /PC, erreur : Portal refused \{title: \[texte\], status: 403\}$/
        );
        console.warn('Guide late');
        expect(await last()).toMatch(/PC, attention : Guide late$/);
    });

    it('hears the errors and the warnings of the page, with their place', async () => {
        const page = new EventEmitter();
        app.emit('web-contents-created', {}, page);
        const says = (level: string, message: string, sourceId: string) =>
            page.emit('console-message', {
                level,
                message,
                sourceId,
                lineNumber: 42,
            });
        says('info', 'nothing to tell', '');
        says('error', 'NG0100', 'file:///C:/Users/Hugo/Aurora/chunk-AB12.js');
        says(
            'warning',
            'net::ERR_FAILED',
            'http://monfournisseur.example.tv/a/1.jpg'
        );
        says('warning', 'alone', '');

        const lines = (await journal.lastLines()).slice(-5);
        expect(lines.map((line) => line.slice(20))).toEqual([
            'page, erreur : NG0100',
            // A frame keeps its own margin, without a stamp.
            lines[1].slice(20),
            'page, attention : net::ERR_FAILED',
            lines[3].slice(20),
            'page, attention : alone',
        ]);
        expect(lines[1]).toBe('    at chunk-AB12.js:42');
        expect(lines[3]).toMatch(/^ {4}at \[adresse \.jpg\]/);
        expect(written()).not.toContain('nothing to tell');
    });

    it('hears the threads of the database and of the guide', async () => {
        const worker = { stderr: new EventEmitter() };
        process.emit('worker', worker as never);
        worker.stderr.emit('data', Buffer.from('[DB] The check mark stays\n'));
        expect(await last()).toMatch(
            /tâche de fond, erreur : \[DB\] The check mark stays$/
        );
    });

    it('writes at once what may be the last thing: an error, a page that falls', () => {
        process.emit(
            'uncaughtExceptionMonitor',
            new TypeError('x is not a function')
        );
        expect(written()).toContain(
            'PC, erreur : Pas rattrapée : TypeError: x is not a function'
        );
        app.emit(
            'render-process-gone',
            {},
            {},
            { reason: 'crashed', exitCode: 5 }
        );
        expect(written()).toContain('page, erreur : Tombée : crashed (5)');
    });

    it('says which process fell, never the one that ended well', async () => {
        const gone = (type: string, reason: string) =>
            app.emit('child-process-gone', {}, { type, reason, exitCode: 1 });
        gone('Utility', 'clean-exit');
        gone('GPU', 'oom');
        app.emit(
            'render-process-gone',
            {},
            {},
            { reason: 'clean-exit', exitCode: 0 }
        );
        expect(await last()).toMatch(/GPU, erreur : Tombé : oom \(1\)$/);
        expect(written()).not.toContain('clean-exit');
    });

    it('closes when Windows shuts down, or when the app has quit', () => {
        const mine = newFolder();
        const closing = appOf(mine);
        let own: ErrorJournal | undefined;
        jest.isolateModules(() => {
            own = jest
                .requireActual('./error-journal-install')
                .installErrorJournal(closing);
        });
        if (!own) throw new Error('No journal installed');
        try {
            const window = new EventEmitter();
            closing.emit('browser-window-created', {}, window);
            own.flushSync();
            expect(written(mine)).not.toContain('Aurora se ferme');
            const close = jest.spyOn(own, 'close');
            window.emit('session-end');
            expect(close).toHaveBeenCalledTimes(1);
            closing.emit('quit');
            expect(close).toHaveBeenCalledTimes(2);
            expect(written(mine).match(/Aurora se ferme/g)).toHaveLength(1);
        } finally {
            rmSync(mine, { recursive: true, force: true });
        }
    });
});
