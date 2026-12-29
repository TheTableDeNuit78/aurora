import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErrorJournal } from './error-journal';

const WAIT_MS = 3_000;
const NOW = new Date(2026, 11, 23, 6, 31, 5);

describe('ErrorJournal (IDEE-199)', () => {
    let folder: string;
    let file: string;
    let before: string;

    beforeEach(() => {
        folder = mkdtempSync(join(tmpdir(), 'aurora-journal-'));
        file = join(folder, 'journal-des-erreurs.log');
        before = join(folder, 'journal-des-erreurs.avant.log');
        jest.useFakeTimers({
            now: NOW,
            doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        rmSync(folder, { recursive: true, force: true });
    });

    const starts = () => new ErrorJournal(folder, () => 'Aurora 1.4.0');
    const written = () => readFileSync(file, 'utf8');

    it('touches no file before three seconds, then writes without being waited for', async () => {
        const journal = starts();
        journal.note('erreur', 'PC', () => 'Guide failed');
        jest.advanceTimersByTime(WAIT_MS - 1);
        expect(jest.getTimerCount()).toBe(1);
        expect(existsSync(file)).toBe(false);

        jest.advanceTimersByTime(1);
        // On its way: this very turn has not waited for the disk.
        expect(existsSync(file)).toBe(false);
        expect(await journal.lastLines()).toEqual([
            '2026-12-23 06:31:05 Aurora 1.4.0 démarre',
            '2026-12-23 06:31:05 PC, erreur : Guide failed',
        ]);
    });

    it('says a repeated error once, with its count, and its next lines set back', async () => {
        const journal = starts();
        for (let i = 0; i < 12; i++)
            journal.note(
                'erreur',
                'page',
                () => 'NG0100\nchanged\n    at a.js:1:2'
            );
        journal.note(
            'attention',
            'page',
            () => 'NG0100\nchanged\n    at a.js:1:2'
        );

        expect((await journal.lastLines()).slice(1)).toEqual([
            '2026-12-23 06:31:05 page, erreur ×12 : NG0100',
            '  changed',
            '    at a.js:1:2',
            '2026-12-23 06:31:05 page, attention : NG0100',
            '  changed',
            '    at a.js:1:2',
        ]);
    });

    it('hides what is personal, whoever says it', async () => {
        const journal = starts();
        journal.note(
            'erreur',
            'page',
            () =>
                'Playback of "Les Évadés" failed http://fournisseur.example.tv/movie/hugo59/motdepasse/42.mkv'
        );
        journal.close();
        expect(written()).toContain(
            'Playback of "[texte]" failed [adresse .mkv]'
        );
        for (const personal of [
            'Évadés',
            'fournisseur',
            'hugo59',
            'motdepasse',
        ])
            expect(written()).not.toContain(personal);
    });

    it('counts what loops instead of keeping it, and stops reading it', async () => {
        const journal = starts();
        const say = jest.fn(() => `different ${say.mock.calls.length}`);
        for (let i = 0; i < 2_000; i++) journal.note('erreur', 'PC', say);

        const lines = await journal.lastLines();
        expect(say).toHaveBeenCalledTimes(500);
        expect(lines).toHaveLength(1 + 100 + 1);
        expect(lines[101]).toBe(
            '2026-12-23 06:31:05 … et 1900 de plus, pas gardées'
        );
        // The next packet listens again.
        journal.note('erreur', 'PC', () => 'later');
        expect((await journal.lastLines()).pop()).toContain('erreur : later');
    });

    it('never holds more than a megabyte, the oldest thrown away', async () => {
        const journal = starts();
        const long = 'mot '.repeat(140);
        for (let packet = 0; packet < 60; packet++) {
            for (let i = 0; i < 100; i++)
                journal.note('erreur', 'PC', () => `${packet}-${i} ${long}`);
            journal.flushSync();
        }
        expect(statSync(file).size).toBeLessThanOrEqual(512 * 1024);
        expect(statSync(before).size).toBeLessThanOrEqual(512 * 1024);
        expect(statSync(before).size).toBeGreaterThan(400 * 1024);

        const lines = await journal.lastLines();
        expect(lines).toHaveLength(200);
        expect(lines.some((line) => line.includes(' : 59-0 '))).toBe(true);
    });

    it('says at its next start that Aurora stopped without closing, once', async () => {
        const stopped =
            '2026-12-23 06:31:05 La fois d’avant, Aurora s’est arrêtée sans se fermer';
        starts().close();
        expect(written()).toBe(
            '2026-12-23 06:31:05 Aurora 1.4.0 démarre\n2026-12-23 06:31:05 Aurora se ferme\n'
        );

        // Closed well before; then stopped in full run, its journal just begun.
        const killed = starts();
        killed.note('erreur', 'PC', () => 'the last thing: Aurora se ferme');
        killed.flushSync();
        expect(written()).not.toContain(stopped);

        starts().close();
        expect(written().split(stopped)).toHaveLength(2);
        starts().close();
        expect(written().split(stopped)).toHaveLength(2);
    });

    it('closes once, and hears nothing after', async () => {
        const journal = starts();
        journal.close();
        journal.note('erreur', 'PC', () => 'too late');
        journal.close();
        // An error on the way out: written at once, or in its three seconds.
        journal.flushSync();
        jest.advanceTimersByTime(WAIT_MS);
        expect(
            (await journal.lastLines()).map((line) => line.slice(20))
        ).toEqual(['Aurora 1.4.0 démarre', 'Aurora se ferme']);
    });

    it('never breaks the app: a folder gone, a file held, words that throw', async () => {
        const nowhere = new ErrorJournal(
            join(folder, 'gone'),
            () => 'Aurora 1.4.0'
        );
        nowhere.note('erreur', 'PC', () => 'x');
        jest.advanceTimersByTime(WAIT_MS);
        nowhere.close();
        expect(await nowhere.lastLines()).toEqual([]);

        // The old file cannot be replaced: the journal stays within its size.
        mkdirSync(join(before, 'held'), { recursive: true });
        writeFileSync(file, `${'x'.repeat(512 * 1024 - 1)}\n`);
        const held = starts();
        held.note('erreur', 'PC', () => {
            throw new Error('Les Évadés');
        });
        held.close();
        expect(statSync(file).size).toBe(512 * 1024);

        rmSync(before, { recursive: true });
        const free = starts();
        free.note('erreur', 'PC', () => {
            throw new Error('Les Évadés');
        });
        free.close();
        expect(written()).toContain('PC, erreur : [illisible]');
    });
});
