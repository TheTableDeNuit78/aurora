import path from 'node:path';
import {
    plannedSubtitlePaths,
    subtitleExtension,
    subtitleLanguageTag,
    subtitleRequestHeaders,
    writeDownloadSubtitles,
    type DownloadSubtitleDeps,
} from './download-subtitles';

// 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous titre a
// part fait le faire »): subtitles sent apart from the film are written
// beside it once it is complete.

const VIDEO = path.join('D:', 'Films', 'Film.mkv');
const at = (name: string) => path.join('D:', 'Films', name);

function fakeDisk(
    bodies: Record<string, Buffer | null | Error>,
    existing: string[] = []
) {
    const files = new Map<string, Buffer>(
        existing.map((f) => [f, Buffer.from('his own')])
    );
    const asked: { url: string; headers: Record<string, string> }[] = [];
    let clock = 0;
    const deps: DownloadSubtitleDeps = {
        fetchBytes: async (url, headers) => {
            asked.push({ url, headers });
            const body = bodies[url];
            if (body instanceof Error) throw body;
            return body ?? null;
        },
        writeFile: async (file, data) => {
            if (files.has(file)) {
                throw Object.assign(new Error('exists'), { code: 'EEXIST' });
            }
            files.set(file, data);
        },
        link: async (from, to) => {
            if (files.has(to)) {
                throw Object.assign(new Error('exists'), { code: 'EEXIST' });
            }
            files.set(to, files.get(from) as Buffer);
        },
        rename: async (from, to) => {
            files.set(to, files.get(from) as Buffer);
            files.delete(from);
        },
        exists: async (file) => files.has(file),
        unlink: async (file) => {
            if (!files.delete(file)) {
                throw Object.assign(new Error('absent'), { code: 'ENOENT' });
            }
        },
        timeoutMs: 1000,
        budgetMs: 30_000,
        now: () => clock,
    };
    return {
        deps,
        files,
        asked,
        advance: (ms: number) => {
            clock += ms;
        },
    };
}

describe('download subtitles (4-14)', () => {
    it('names them beside the film: Film.fr.srt, Film.fr2.srt, Film.sub.vtt', () => {
        expect(subtitleLanguageTag('PT-br')).toBe('pt-br');
        expect(subtitleLanguageTag('../../fr')).toBe('fr');
        expect(subtitleLanguageTag(null)).toBe('sub');
        expect(subtitleLanguageTag('***')).toBe('sub');
        expect(subtitleExtension('https://s.example/x.VTT?t=1')).toBe('vtt');
        expect(subtitleExtension('https://s.example/x.php')).toBe('srt');
        expect(
            plannedSubtitlePaths(VIDEO, [
                { language: 'fr', url: 'https://s.example/1.srt' },
                { language: 'fr', url: 'https://s.example/2.srt' },
                { language: null, url: 'https://s.example/3.vtt' },
            ]).map((p) => p.path)
        ).toEqual([at('Film.fr.srt'), at('Film.fr2.srt'), at('Film.sub.vtt')]);
    });

    it('sends the film headers to its own host only', () => {
        const headers = { 'User-Agent': 'UA', Referer: 'http://p.example/' };
        expect(
            subtitleRequestHeaders(
                'http://p.example/movie/1.mkv',
                'http://p.example/sub/1.srt',
                headers
            )
        ).toEqual(headers);
        expect(
            subtitleRequestHeaders(
                'http://p.example/movie/1.mkv',
                'https://other.example/1.srt',
                headers
            )
        ).toEqual({ 'User-Agent': 'UA' });
        expect(
            subtitleRequestHeaders('not a url', 'https://o.example/1.srt', {})
        ).toEqual({});
    });

    it('writes each one with its size, skips the empty, failed and present ones, never overwrites', async () => {
        const { deps, files, asked } = fakeDisk(
            {
                'https://s.example/fr.srt': Buffer.from(
                    '1\n00:00 --> 00:01\nSalut'
                ),
                'https://s.example/en.srt': Buffer.from(
                    '1\n00:00 --> 00:01\nHi'
                ),
                'https://s.example/empty.srt': null,
                'https://s.example/down.srt': new Error('ECONNRESET'),
            },
            [at('Film.en.srt')]
        );
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        try {
            const written = await writeDownloadSubtitles(
                VIDEO,
                [
                    { language: 'fr', url: 'https://s.example/fr.srt' },
                    { language: 'en', url: 'https://s.example/en.srt' },
                    { language: 'de', url: 'https://s.example/empty.srt' },
                    { language: 'es', url: 'https://s.example/down.srt' },
                ],
                { url: 'http://p.example/movie/1.mkv' },
                deps
            );
            expect(written).toEqual([
                {
                    path: at('Film.fr.srt'),
                    bytes: Buffer.byteLength('1\n00:00 --> 00:01\nSalut'),
                },
            ]);
        } finally {
            warn.mockRestore();
        }
        expect(files.get(at('Film.en.srt'))?.toString()).toBe('his own');
        // The one already there is not even asked for.
        expect(asked.map((a) => a.url)).not.toContain(
            'https://s.example/en.srt'
        );
        expect([...files.keys()].filter((f) => f.endsWith('.part'))).toEqual(
            []
        );
    });

    it('never replaces a file that appears between the check and the write', async () => {
        const { deps, files } = fakeDisk({
            'https://s.example/fr.srt': Buffer.from('new'),
        });
        const write = deps.writeFile;
        const racing: DownloadSubtitleDeps = {
            ...deps,
            writeFile: async (file, data) => {
                await write(file, data);
                files.set(at('Film.fr.srt'), Buffer.from('his own'));
            },
        };
        expect(
            await writeDownloadSubtitles(
                VIDEO,
                [{ language: 'fr', url: 'https://s.example/fr.srt' }],
                { url: 'http://p.example/1.mkv' },
                racing
            )
        ).toEqual([]);
        expect(files.get(at('Film.fr.srt'))?.toString()).toBe('his own');
        expect(files.has(at('Film.fr.srt.part'))).toBe(false);
    });

    it('never touches a .part that is not its own', async () => {
        const { deps, files } = fakeDisk(
            { 'https://s.example/fr.srt': Buffer.from('new') },
            [at('Film.fr.srt.part')]
        );
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        try {
            expect(
                await writeDownloadSubtitles(
                    VIDEO,
                    [{ language: 'fr', url: 'https://s.example/fr.srt' }],
                    { url: 'http://p.example/1.mkv' },
                    deps
                )
            ).toEqual([]);
        } finally {
            warn.mockRestore();
        }
        expect(files.get(at('Film.fr.srt.part'))?.toString()).toBe('his own');
    });

    it('falls back to a checked rename on a disk without hard links', async () => {
        const { deps, files } = fakeDisk({
            'https://s.example/fr.srt': Buffer.from('ok'),
        });
        const noLinks: DownloadSubtitleDeps = {
            ...deps,
            link: async () => {
                throw Object.assign(new Error('no links'), { code: 'EPERM' });
            },
        };
        expect(
            await writeDownloadSubtitles(
                VIDEO,
                [{ language: 'fr', url: 'https://s.example/fr.srt' }],
                { url: 'http://p.example/1.mkv' },
                noLinks
            )
        ).toEqual([{ path: at('Film.fr.srt'), bytes: 2 }]);
        expect(files.get(at('Film.fr.srt'))?.toString()).toBe('ok');
    });

    it('stops waiting for a silent subtitle at its bound, then goes on', async () => {
        const { deps } = fakeDisk({
            'https://s.example/en.srt': Buffer.from('ok'),
        });
        const silent: DownloadSubtitleDeps = {
            ...deps,
            timeoutMs: 50,
            fetchBytes: (url, headers, unsafe, signal) =>
                url.endsWith('fr.srt')
                    ? new Promise((_, reject) =>
                          signal.addEventListener('abort', () =>
                              reject(new Error('aborted'))
                          )
                      )
                    : deps.fetchBytes(url, headers, unsafe, signal),
        };
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        try {
            expect(
                await writeDownloadSubtitles(
                    VIDEO,
                    [
                        { language: 'fr', url: 'https://s.example/fr.srt' },
                        { language: 'en', url: 'https://s.example/en.srt' },
                    ],
                    { url: 'http://p.example/1.mkv' },
                    silent
                )
            ).toEqual([{ path: at('Film.en.srt'), bytes: 2 }]);
        } finally {
            warn.mockRestore();
        }
    });

    it('skips the rest once all of them used up their time together', async () => {
        const { deps, asked, advance } = fakeDisk({
            'https://s.example/fr.srt': Buffer.from('ok'),
            'https://s.example/en.srt': Buffer.from('ok'),
        });
        const slow: DownloadSubtitleDeps = {
            ...deps,
            budgetMs: 1000,
            fetchBytes: async (url, headers, unsafe, signal) => {
                advance(1000);
                return deps.fetchBytes(url, headers, unsafe, signal);
            },
        };
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        try {
            expect(
                await writeDownloadSubtitles(
                    VIDEO,
                    [
                        { language: 'fr', url: 'https://s.example/fr.srt' },
                        { language: 'en', url: 'https://s.example/en.srt' },
                    ],
                    { url: 'http://p.example/1.mkv' },
                    slow
                )
            ).toEqual([{ path: at('Film.fr.srt'), bytes: 2 }]);
        } finally {
            warn.mockRestore();
        }
        expect(asked.map((a) => a.url)).toEqual(['https://s.example/fr.srt']);
    });
});
