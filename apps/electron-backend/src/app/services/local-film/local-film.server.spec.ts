import { appendFile, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { isLocalFilmUrl } from '@iptvnator/shared/interfaces';
import { FILM_LET_GO_MS, isFilmWatched } from './film-watched';
import { hostedPcFilms } from './hosted-pc-films';
import { LocalFilmServer, localFilms, type FilmEnd } from './local-film.server';

jest.mock('../../database/connection', () => ({ getDatabase: jest.fn() }));
jest.mock('../hosted-mirror-accounts', () => ({
    sharedXtreamAccounts: jest.fn(),
}));
jest.mock('./pc-films', () => ({
    listPcFilms: jest.fn(),
    pcFilmPath: async (_db: unknown, id: number) =>
        id === 11 ? '/films/one.mkv' : null,
}));

describe('LocalFilmServer (idea 130)', () => {
    let dir: string;
    let film: string;
    let server: LocalFilmServer;
    let url: string;

    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'local-film-'));
        film = join(dir, 'Le Film.MKV');
        await writeFile(film, '0123456789');
        server = new LocalFilmServer();
        url = await server.open(film);
    });

    afterEach(async () => {
        server.shutdown();
        await rm(dir, { force: true, recursive: true });
    });

    async function ask(
        range?: string,
        { at = url, method = 'GET' }: { at?: string; method?: string } = {}
    ) {
        const answer = await fetch(at, {
            headers: range ? { Range: range } : {},
            method,
        });
        return {
            body: await answer.text(),
            length: answer.headers.get('content-length'),
            range: answer.headers.get('content-range'),
            status: answer.status,
            type: answer.headers.get('content-type'),
        };
    }

    it.each([
        ['the whole film', undefined, 200, '0123456789', null],
        ['a part of it', 'bytes=2-4', 206, '234', 'bytes 2-4/10'],
        ['from a point on', 'bytes=7-', 206, '789', 'bytes 7-9/10'],
        ['up to its end', 'bytes=4-99', 206, '456789', 'bytes 4-9/10'],
        ['its last bytes', 'bytes=-2', 206, '89', 'bytes 8-9/10'],
        ['nothing past its end', 'bytes=10-', 416, '', 'bytes */10'],
        ['whole for several parts', 'bytes=0-1,4-5', 200, '0123456789', null],
    ])('gives the player %s', async (_said, asked, status, body, range) => {
        expect(await ask(asked)).toEqual(
            expect.objectContaining({ body, range, status })
        );
    });

    it('tells its size and its kind without its bytes', async () => {
        expect(await ask(undefined, { method: 'HEAD' })).toEqual({
            body: '',
            length: '10',
            range: null,
            status: 200,
            type: 'video/x-matroska',
        });
    });

    it('lets the page, of another origin, jump in it', async () => {
        const leave = await fetch(url, { method: 'OPTIONS' });
        const jump = await fetch(url, { headers: { Range: 'bytes=2-4' } });

        expect(leave.status).toBe(204);
        expect(leave.headers.get('access-control-allow-headers')).toBe('Range');
        for (const { headers } of [leave, jump]) {
            expect(headers.get('access-control-allow-origin')).toBe('*');
        }
        await jump.text();
    });

    it('keeps one address per film, on this PC alone, known as a local one', async () => {
        const other = join(dir, 'other.ts');
        await writeFile(other, 'other');
        const { hostname, pathname } = new URL(url);
        const listening = (server as unknown as { server: Server }).server;

        expect(hostname).toBe('127.0.0.1');
        // Nothing of the house's network reaches it.
        expect(listening.address()).toMatchObject({ address: '127.0.0.1' });
        // The player picks its engine by the extension.
        expect(pathname).toMatch(/\/film\.mkv$/);
        expect(isLocalFilmUrl(url)).toBe(true);
        expect(await server.open(film)).toBe(url);
        const second = await server.open(other);
        expect(second).not.toBe(url);
        expect(await ask(undefined, { at: second })).toEqual(
            expect.objectContaining({ body: 'other', type: 'video/mp2t' })
        );

        // Moved, both ways to ask for it give the address it had (idea 145).
        const moved = join(dir, 'moved.MKV');
        await rename(film, moved);
        server.follow(film, moved);
        expect(await server.open(moved)).toBe(url);
        expect((await ask(undefined, { at: url })).body).toBe('0123456789');
        expect(await server.open(film)).not.toBe(url);
    });

    it('gives « Mes fichiers » its pictures, a thousand of them without looking through the others', async () => {
        const picture = join(dir, 'poster.JPG');
        await writeFile(picture, 'pixels');
        const at = await server.open(picture);
        expect(await ask(undefined, { at })).toEqual(
            expect.objectContaining({ body: 'pixels', type: 'image/jpeg' })
        );

        // 1 000 posters: 72 ms at each reading of the list, one by one.
        const looked = jest.spyOn(
            Map.prototype as unknown as { entries: () => unknown },
            Symbol.iterator as unknown as 'entries'
        );
        try {
            expect(await server.open(picture)).toBe(at);
            expect(looked).not.toHaveBeenCalled();
        } finally {
            looked.mockRestore();
        }
    });

    it('serves nothing else of the disk, and only reads', async () => {
        const status = async (at: string, method = 'GET') =>
            (await ask(undefined, { at, method })).status;
        const token = new URL(url).pathname.split('/')[2];

        expect(await status(url.replace(token, 'A'.repeat(24)))).toBe(404);
        expect(await status(new URL('/', url).href)).toBe(404);
        expect(await status(url, 'POST')).toBe(405);
        await rm(film);
        expect(await status(url)).toBe(404);
    });

    describe('a film still downloading (idea 131)', () => {
        let coming: string;
        let partial: string;
        let same: boolean;
        /** How many times the server looked at the film for its next bytes. */
        let looks: number;

        const openComing = (end: FilmEnd | null) =>
            server.open(join(dir, 'next.mp4'), {
                end,
                same: () => {
                    looks++;
                    return same;
                },
                size: 10,
            });

        beforeEach(async () => {
            partial = join(dir, 'next.mp4.part');
            same = true;
            looks = 0;
            await writeFile(partial, '01234');
            coming = await openComing(null);
        });

        /** The download ends: its file takes the film's own name. */
        const finish = () => rename(partial, join(dir, 'next.mp4'));

        /** The answer once its first bytes are read, the rest to come. */
        async function started(): Promise<() => Promise<string>> {
            const { body } = await fetch(coming);
            const reader = body!
                .pipeThrough(new TextDecoderStream())
                .getReader();
            const first = (await reader.read()).value ?? '';
            return async () => {
                let text = first;
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) return text;
                    text += value;
                }
            };
        }

        it('gives what is there, then the rest as it comes, its new name included', async () => {
            const rest = await started();
            await appendFile(partial, '567');
            await appendFile(partial, '89');
            await finish();

            await expect(rest()).resolves.toBe('0123456789');
            // Whole, it keeps its address.
            expect(await ask('bytes=8-', { at: coming })).toEqual(
                expect.objectContaining({ body: '89', range: 'bytes 8-9/10' })
            );
        });

        // Idea 148: a game holds the downloads, not the one he watches.
        it('is watched while the player reads it, and a little after', async () => {
            const watched = () => isFilmWatched(join(dir, 'next.mp4'));
            expect(watched()).toBe(false);
            const rest = await started();
            expect(watched()).toBe(true);
            await appendFile(partial, '56789');
            await finish();
            await rest();

            let clock = Date.now();
            const now = jest.spyOn(Date, 'now').mockImplementation(() => clock);
            try {
                // The server lets it go just after its last byte.
                for (let tries = 0; watched() && tries < 100; tries++) {
                    await wait(20);
                    clock += FILM_LET_GO_MS;
                }
                expect(watched()).toBe(false);
            } finally {
                now.mockRestore();
            }
        });

        it('says its whole size at once, and waits where the player jumps', async () => {
            const jump = await fetch(coming, {
                headers: { Range: 'bytes=7-' },
            });
            expect(jump.headers.get('content-range')).toBe('bytes 7-9/10');
            await appendFile(partial, '56789');

            await expect(jump.text()).resolves.toBe('789');
        });

        it('gives the end fetched ahead without waiting, until the film is whole', async () => {
            await openComing({ bytes: Buffer.from('789'), from: 7 });
            const coming78 = await ask('bytes=7-8', { at: coming });
            expect(coming78).toEqual(expect.objectContaining({ body: '78' }));
            expect(await ask('bytes=-1', { at: coming })).toEqual(
                expect.objectContaining({ body: '9', range: 'bytes 9-9/10' })
            );

            // Read on from the disk, it goes from one to the other.
            const rest = await started();
            await appendFile(partial, '56');
            await expect(rest()).resolves.toBe('0123456789');

            await appendFile(partial, '789');
            await finish();
            await ask('bytes=0-0', { at: coming });
            const { films } = server as unknown as {
                films: Map<string, { coming: unknown }>;
            };
            expect([...films.values()].map((kept) => kept.coming)).toEqual([
                null,
                null,
            ]);
        });

        it('looks no further once the player is gone', async () => {
            const player = new AbortController();
            const { body } = await fetch(coming, { signal: player.signal });
            await body!.getReader().read();
            player.abort();

            let seen = -1;
            for (let tries = 0; looks !== seen && tries < 5; tries++) {
                seen = looks;
                await wait(500);
            }
            expect(looks).toBe(seen);
        });

        it.each([
            ['cancelled, or begun again', async () => void (same = false)],
            ['taken away', () => rm(partial)],
            ['finished shorter than said', finish],
        ])(
            'ends rather than waits for ever, once it is %s',
            async (_said, stop) => {
                const rest = await started();
                await stop();

                await expect(rest()).rejects.toThrow();
            }
        );
    });

    // One server for both: a film moved while the phone plays it is followed.
    it('serves the phone from the same place as the PC (idea 137)', async () => {
        const open = jest
            .spyOn(localFilms, 'open')
            .mockResolvedValue('http://127.0.0.1:1/film');
        try {
            await expect(hostedPcFilms.open(11)).resolves.toBe(
                'http://127.0.0.1:1/film'
            );
            expect(open).toHaveBeenCalledWith('/films/one.mkv');
            open.mockClear();
            await expect(hostedPcFilms.open(12)).resolves.toBeNull();
            expect(open).not.toHaveBeenCalled();
        } finally {
            open.mockRestore();
        }
    });
});
