const mockHandlers = new Map<string, () => Promise<unknown>>();
const mockClipboard = { held: false, text: '' };
jest.mock('electron', () => ({
    app: { getVersion: () => '1.4.0' },
    clipboard: {
        readText: () => mockClipboard.text,
        writeText: (text: string) => {
            if (!mockClipboard.held) mockClipboard.text = text;
        },
    },
    ipcMain: {
        handle: (channel: string, handler: () => Promise<unknown>) =>
            mockHandlers.set(channel, handler),
    },
}));
const mockAccounts = { read: (): unknown => [] };
jest.mock('../database/connection', () => ({
    getDatabase: async () => ({
        select: () => ({ from: async () => mockAccounts.read() }),
    }),
}));
const mockJournal = { lines: [] as string[] };
jest.mock('../services/error-journal-install', () => ({
    errorJournal: () => ({ lastLines: async () => mockJournal.lines }),
}));

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ERROR_REPORT_COPY } from '@iptvnator/shared/interfaces';
import { registerErrorReportHandlers } from './error-report.events';

/** « Copier le rapport » (IDEE-199), as the page asks it. */
describe('error-report.events', () => {
    const copy = () => {
        registerErrorReportHandlers();
        const handler = mockHandlers.get(ERROR_REPORT_COPY);
        if (!handler) throw new Error('no handler registered');
        return handler();
    };
    const at = '2026-12-23 06:31:05';

    beforeEach(() => {
        mockHandlers.clear();
        Object.assign(mockClipboard, { held: false, text: 'avant' });
        mockAccounts.read = () => [];
        mockJournal.lines = [`${at} Aurora 1.4.0 démarre`];
    });

    it('copies the journal under the version, and counts its errors', async () => {
        mockJournal.lines = [
            `${at} La fois d’avant, Aurora s’est arrêtée sans se fermer`,
            `${at} Aurora 1.4.0 démarre`,
            `${at} page, erreur ×12 : ERROR TypeError: e.sub is not a function`,
            '      at open (chunk-AB12.js:1:2)',
            `${at} PC, attention : [Downloads] timeout`,
        ];

        await expect(copy()).resolves.toEqual({ success: true, errors: 14 });

        const [title, about, , , ...rest] = mockClipboard.text.split('\n');
        expect(title).toMatch(/^Rapport d’erreurs d’Aurora, /);
        expect(about).toMatch(
            /^Aurora 1\.4\.0, Electron .+, mémoire \d+ Go dont \d+ libres, ouverte depuis (?:\d+ h )?\d+(?: min)?$/
        );
        expect(rest).toEqual(mockJournal.lines);
    });

    it('says which commit the app was built from, when it is known', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'aurora-build-'));
        const before = Object.getOwnPropertyDescriptor(
            process,
            'resourcesPath'
        );
        Object.defineProperty(process, 'resourcesPath', {
            configurable: true,
            value: folder,
        });
        try {
            writeFileSync(join(folder, 'aurora-commit.txt'), '03758d529\n');
            await copy();
            expect(mockClipboard.text).toContain(
                '\nAurora 1.4.0 (03758d529), Electron '
            );
        } finally {
            if (before) Object.defineProperty(process, 'resourcesPath', before);
            else Reflect.deleteProperty(process, 'resourcesPath');
            rmSync(folder, { recursive: true, force: true });
        }
    });

    it('says that no error was noted', async () => {
        await expect(copy()).resolves.toEqual({ success: true, errors: 0 });
        expect(mockClipboard.text).toContain('\nAucune erreur notée.\n');
    });

    it('looks once more for the values of his accounts', async () => {
        mockAccounts.read = () => [
            {
                name: 'Mon salon',
                username: 'hugo59',
                password: 'mot de passe+1',
                macAddress: '00:1A:79:12:34:56',
                serverUrl: 'http://monfournisseur.example.tv:8080',
                url: null,
            },
            {
                name: 'TV',
                url: 'http://autre.example.org/get.php?username=lui77&password=sesame&type=m3u_plus',
                epgUrls: JSON.stringify([
                    'http://guide.example.net/live/abonne8/clef99/12.ts',
                ]),
            },
        ];
        mockJournal.lines = [
            `${at} page, erreur : MON SALON refusé pour hugo59, mot de passe+1`,
            `${at} page, erreur : mot%20de%20passe%2B1 00:1a:79:12:34:56`,
            `${at} page, erreur : monfournisseur.example.tv autre.example.org`,
            `${at} page, erreur : lui77 sesame guide.example.net abonne8 clef99`,
            `${at} page, erreur : TV m3u_plus`,
        ];

        await copy();

        expect(mockClipboard.text.split('\n').slice(4)).toEqual([
            `${at} page, erreur : [compte] refusé pour [compte], [compte]`,
            `${at} page, erreur : [compte] [compte]`,
            `${at} page, erreur : [compte] [compte]`,
            `${at} page, erreur : [compte] [compte] [compte] [compte] [compte]`,
            `${at} page, erreur : TV m3u_plus`,
        ]);
    });

    it('goes without them when the database fails, and says so', async () => {
        mockAccounts.read = () => {
            throw new Error('database disk image is malformed');
        };

        await expect(copy()).resolves.toMatchObject({ success: true });

        expect(mockClipboard.text).toContain(
            '\nTes comptes n’ont pas pu être relus.\n'
        );
        expect(mockClipboard.text).not.toContain('malformed');
    });

    it('does not wait for ever for a database that never answers', async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
        try {
            mockAccounts.read = () => new Promise(() => undefined);
            const copied = copy();
            // The journal, then the database, are asked in turn.
            for (let turn = 0; turn < 10; turn++) await Promise.resolve();
            jest.advanceTimersByTime(2_000);
            await expect(copied).resolves.toMatchObject({ success: true });
        } finally {
            jest.useRealTimers();
        }
    });

    it('keeps the last entries, whole, in a text he can paste', async () => {
        mockJournal.lines = Array.from({ length: 100 }, (_, entry) => [
            `${at} page, erreur : n° ${entry} ${'x'.repeat(480)}`,
            `      at open (chunk-${entry}.js:1:2)`,
        ]).flat();

        await copy();

        const kept = mockClipboard.text.split('\n').slice(4);
        expect(mockClipboard.text.length).toBeLessThan(30_600);
        expect(kept[0]).toBe('…');
        expect(kept[1]).toMatch(/^2026-12-23 06:31:05 page, erreur : n° /);
        expect(kept[kept.length - 1]).toBe('      at open (chunk-99.js:1:2)');
    });

    it('says when another program holds the clipboard', async () => {
        mockClipboard.held = true;
        await expect(copy()).resolves.toMatchObject({ success: false });
    });
});
