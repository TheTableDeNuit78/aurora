import path from 'node:path';
import { onDownloadUpdate } from './download-broadcast';
import { writeSubtitlesAfterFilm } from './download-subtitles-store';
import type { DownloadSubtitleDeps } from './download-subtitles';
import type { DownloadsDatabase, DownloadTask } from './download-task';

// 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous titre a
// part fait le faire »): once the film is complete, the subtitles asked for
// with it are written beside it, and what was written stays on the row.

const VIDEO = path.join('D:', 'Films', 'Film.mkv');
const at = (name: string) => path.join('D:', 'Films', name);
const FR = 'https://subs.example/fr.srt';
const EN = 'https://subs.example/en.vtt';

function fakeDb(column: string | null | Error) {
    const updates: Record<string, unknown>[] = [];
    const db = {
        select: jest.fn(() => ({
            from: () => ({
                where: () => ({
                    limit: async () => {
                        if (column instanceof Error) throw column;
                        return [{ subtitles: column }];
                    },
                }),
            }),
        })),
        update: jest.fn(() => ({
            set: (values: Record<string, unknown>) => ({
                where: async () => {
                    updates.push(values);
                },
            }),
        })),
    };
    return { db: db as unknown as DownloadsDatabase, raw: db, updates };
}

function fakeDisk(bodies: Record<string, string>, existing: string[] = []) {
    const files = new Map<string, Buffer>(
        existing.map((f) => [f, Buffer.from('his own')])
    );
    const deps: DownloadSubtitleDeps = {
        fetchBytes: async (url) =>
            bodies[url] === undefined ? null : Buffer.from(bodies[url]),
        writeFile: async (file, data) => {
            files.set(file, data);
        },
        link: async (from, to) => {
            if (files.has(to)) {
                throw Object.assign(new Error('exists'), { code: 'EEXIST' });
            }
            files.set(to, files.get(from) as Buffer);
        },
        rename: async () => undefined,
        exists: async (file) => files.has(file),
        unlink: async (file) => {
            files.delete(file);
        },
        timeoutMs: 1000,
        budgetMs: 30_000,
        now: () => 0,
    };
    return { deps, files };
}

const task = {
    id: 42,
    url: 'https://provider.example/movie/u/p/1.mkv',
    headers: { 'User-Agent': 'Aurora' },
};

/** What the list of downloads is told. */
const told = jest.fn();
onDownloadUpdate(told);

describe('writeSubtitlesAfterFilm (4-14)', () => {
    beforeEach(() => told.mockClear());

    it('writes the subtitles asked for beside the film and keeps them on the row', async () => {
        const { db, updates } = fakeDb(
            JSON.stringify({
                requested: [
                    { language: 'fr', url: FR },
                    { language: 'en', url: EN },
                ],
                written: [],
            })
        );
        const disk = fakeDisk({ [FR]: 'un', [EN]: 'deux!' });
        const fetchBytes = jest.fn(disk.deps.fetchBytes);

        const written = await writeSubtitlesAfterFilm(db, task, VIDEO, {
            ...disk.deps,
            fetchBytes,
        });

        // 5-TELECHARGEMENT-FINI-DIT-TARD-F8: the list says the film is done
        // before its subtitles are fetched, up to 30 s sooner.
        expect(told).toHaveBeenCalledTimes(1);
        expect(told.mock.invocationCallOrder[0]).toBeLessThan(
            fetchBytes.mock.invocationCallOrder[0]
        );
        expect(written).toEqual([
            { path: at('Film.fr.srt'), bytes: 2 },
            { path: at('Film.en.vtt'), bytes: 5 },
        ]);
        expect(disk.files.get(at('Film.fr.srt'))?.toString()).toBe('un');
        expect(updates).toHaveLength(1);
        expect(JSON.parse(updates[0]['subtitles'] as string)).toEqual({
            requested: [
                { language: 'fr', url: FR },
                { language: 'en', url: EN },
            ],
            written,
        });
    });

    it('asks nothing and writes nothing when no subtitle was asked for', async () => {
        const empty = fakeDb(null);
        const disk = fakeDisk({ [FR]: 'un' });
        await expect(
            writeSubtitlesAfterFilm(empty.db, task, VIDEO, disk.deps)
        ).resolves.toEqual([]);
        expect(empty.raw.update).not.toHaveBeenCalled();
        expect(disk.files.size).toBe(0);
        expect(told).not.toHaveBeenCalled();
    });

    it('never reads the row for a TV archive: it has no subtitles', async () => {
        const archive = fakeDb(
            JSON.stringify({ requested: [{ language: 'fr', url: FR }] })
        );
        const disk = fakeDisk({ [FR]: 'un' });
        await expect(
            writeSubtitlesAfterFilm(
                archive.db,
                {
                    ...task,
                    catchup: { startTimestamp: 1 } as DownloadTask['catchup'],
                },
                VIDEO,
                disk.deps
            )
        ).resolves.toEqual([]);
        expect(archive.raw.select).not.toHaveBeenCalled();
        expect(disk.files.size).toBe(0);
    });

    it('keeps each written path once after a retry, the older ones too', async () => {
        const { db, updates } = fakeDb(
            JSON.stringify({
                requested: [
                    { language: 'fr', url: FR },
                    { language: 'en', url: EN },
                ],
                written: [{ path: at('Film.fr.srt'), bytes: 2 }],
            })
        );
        // Film.fr.srt is already there (written before the crash): skipped.
        const disk = fakeDisk({ [FR]: 'un', [EN]: 'deux!' }, [
            at('Film.fr.srt'),
        ]);

        const written = await writeSubtitlesAfterFilm(
            db,
            task,
            VIDEO,
            disk.deps
        );

        expect(written).toEqual([{ path: at('Film.en.vtt'), bytes: 5 }]);
        expect(JSON.parse(updates[0]['subtitles'] as string).written).toEqual([
            { path: at('Film.fr.srt'), bytes: 2 },
            { path: at('Film.en.vtt'), bytes: 5 },
        ]);
    });

    it('never throws: a database in trouble leaves the film done, nothing written', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const broken = fakeDb(new Error('database is locked'));
        const disk = fakeDisk({ [FR]: 'un' });
        await expect(
            writeSubtitlesAfterFilm(broken.db, task, VIDEO, disk.deps)
        ).resolves.toEqual([]);
        expect(disk.files.size).toBe(0);
        expect(warn).toHaveBeenCalledWith(
            '[Downloads] Subtitles of download 42 not written:',
            'database is locked'
        );
        warn.mockRestore();
    });

    it('updates nothing when every subtitle failed', async () => {
        const { db, raw } = fakeDb(
            JSON.stringify({ requested: [{ language: 'fr', url: FR }] })
        );
        const disk = fakeDisk({});
        await expect(
            writeSubtitlesAfterFilm(db, task, VIDEO, disk.deps)
        ).resolves.toEqual([]);
        expect(raw.update).not.toHaveBeenCalled();
    });
});
