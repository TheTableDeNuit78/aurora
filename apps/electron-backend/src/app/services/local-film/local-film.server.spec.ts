import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isLocalFilmUrl } from '@iptvnator/shared/interfaces';
import { LocalFilmServer } from './local-film.server';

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
});
