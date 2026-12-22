import path from 'node:path';
import {
    DOWNLOAD_SUBTITLES_MAX,
    decodeDownloadSubtitles,
    encodeDownloadSubtitles,
    isSubtitleBesideFilm,
    normalizeDownloadSubtitles,
    removeWrittenSubtitles,
    type SubtitleRemovalDeps,
} from './download-subtitles-record';

// 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17): what a download row keeps
// of its subtitles, and how they leave the disk with the film.

const VIDEO = path.join('D:', 'Films', 'Film.mkv');
const at = (name: string) => path.join('D:', 'Films', name);

describe('download subtitles record (4-14)', () => {
    it('keeps only http(s) addresses, each once, at most 16', () => {
        const many = Array.from({ length: 30 }, (_, i) => ({
            url: `https://s.example/${i}.srt`,
            language: 'fr',
        }));
        expect(normalizeDownloadSubtitles(many)).toHaveLength(
            DOWNLOAD_SUBTITLES_MAX
        );
        expect(
            normalizeDownloadSubtitles([
                { url: 'file:///C:/secret.srt', language: 'fr' },
                { url: 'javascript:alert(1)' },
                { url: `https://s.example/${'a'.repeat(2100)}` },
                { url: 'https://s.example/a.srt', language: '  ' },
                { url: 'https://s.example/a.srt', language: 'en' },
                'https://s.example/b.srt',
                null,
            ])
        ).toEqual([{ url: 'https://s.example/a.srt', language: null }]);
        expect(normalizeDownloadSubtitles('nope')).toEqual([]);
    });

    it('reads its column strictly and writes it back', () => {
        const record = {
            requested: [{ language: 'fr', url: 'https://s.example/fr.srt' }],
            written: [{ path: at('Film.fr.srt'), bytes: 120 }],
        };
        expect(
            decodeDownloadSubtitles(encodeDownloadSubtitles(record))
        ).toEqual(record);
        expect(encodeDownloadSubtitles({ requested: [], written: [] })).toBe(
            null
        );
        const empty = { requested: [], written: [] };
        expect(decodeDownloadSubtitles(null)).toEqual(empty);
        expect(decodeDownloadSubtitles('{oops')).toEqual(empty);
        expect(decodeDownloadSubtitles('[1,2]')).toEqual(empty);
        expect(
            decodeDownloadSubtitles(
                JSON.stringify({
                    requested: [{ url: 'ftp://x/y.srt' }],
                    written: [
                        { path: at('Film.fr.srt'), bytes: 0 },
                        { path: '', bytes: 3 },
                        { path: at('Film.en.srt'), bytes: 1.5 },
                        null,
                        { path: at('Film.de.srt'), bytes: 7 },
                    ],
                })
            )
        ).toEqual({
            requested: [],
            written: [{ path: at('Film.de.srt'), bytes: 7 }],
        });
    });

    it('only calls ours a subtitle beside the film, under its name', () => {
        expect(isSubtitleBesideFilm(VIDEO, at('Film.fr.srt'))).toBe(true);
        expect(isSubtitleBesideFilm(VIDEO, at('Film.pt-br2.vtt'))).toBe(true);
        expect(isSubtitleBesideFilm(VIDEO, at('Film.mkv'))).toBe(false);
        expect(isSubtitleBesideFilm(VIDEO, at('Other.fr.srt'))).toBe(false);
        expect(isSubtitleBesideFilm(VIDEO, at('Film.fr.txt'))).toBe(false);
        expect(isSubtitleBesideFilm(VIDEO, at('Film.srt'))).toBe(false);
        expect(
            isSubtitleBesideFilm(VIDEO, path.join('D:', 'Autre', 'Film.fr.srt'))
        ).toBe(false);
        expect(isSubtitleBesideFilm(VIDEO, at('Film.../x.fr.srt'))).toBe(false);
    });

    it('removes with the film only those still ours, each bounded', async () => {
        const disk = new Map<string, { size: number; link?: boolean }>([
            [at('Film.fr.srt'), { size: 10 }],
            [at('Film.en.srt'), { size: 99 }], // replaced since: not ours
            [at('Film.de.srt'), { size: 5, link: true }],
            [at('Notes.txt'), { size: 4 }],
        ]);
        const removed: string[] = [];
        const deps: SubtitleRemovalDeps = {
            lstat: async (file) => {
                const entry = disk.get(file);
                if (!entry) {
                    throw Object.assign(new Error('absent'), {
                        code: 'ENOENT',
                    });
                }
                return {
                    isFile: () => !entry.link,
                    isSymbolicLink: () => Boolean(entry.link),
                    size: entry.size,
                };
            },
            unlink: async (file) => {
                removed.push(file);
                disk.delete(file);
            },
            timeoutMs: 1000,
        };
        const count = await removeWrittenSubtitles(
            VIDEO,
            [
                { path: at('Film.fr.srt'), bytes: 10 },
                { path: at('Film.en.srt'), bytes: 12 },
                { path: at('Film.de.srt'), bytes: 5 },
                { path: at('Film.it.srt'), bytes: 3 }, // already gone
                { path: at('Notes.txt'), bytes: 4 }, // a row cannot name it
            ],
            deps
        );
        expect(count).toBe(1);
        expect(removed).toEqual([at('Film.fr.srt')]);
        expect(disk.has(at('Notes.txt'))).toBe(true);
    });

    it('does not wait for a delete that hangs', async () => {
        const count = await removeWrittenSubtitles(
            VIDEO,
            [{ path: at('Film.fr.srt'), bytes: 10 }],
            {
                lstat: async () => ({
                    isFile: () => true,
                    isSymbolicLink: () => false,
                    size: 10,
                }),
                unlink: () => new Promise<void>(() => undefined),
                timeoutMs: 20,
            }
        );
        expect(count).toBe(0);
    });
});
