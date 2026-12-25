import {
    createServer,
    request,
    type IncomingMessage,
    type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
    AuroraPcDownload,
    AuroraPcFilm,
    HostedAudioRelayAnswer,
    PcLibraryContents,
    PcLibraryFile,
} from '@iptvnator/shared/interfaces';
import express from 'express';
import type { AudioRelayAsk } from '../audio-relay/parent-audio-relay-link';
import { createHostedPcFilms, HOSTED_PC_FILMS_OPEN } from './hosted-pc-films';

const CODE = '746918';
const AUTH = { Authorization: `Bearer ${CODE}` };
const BYTES = '0123456789';
const FILM: AuroraPcFilm = {
    id: 17,
    playlistId: 'remote-1',
    contentType: 'vod',
    xtreamId: 11,
    categoryId: 101,
    title: 'Synthetic Film',
};
const COMING: AuroraPcDownload = {
    id: 18,
    playlistId: 'remote-1',
    contentType: 'vod',
    xtreamId: 12,
    status: 'downloading',
    percent: 43,
};

/** « Mes fichiers »: a film of the PC's disk, its picture beside it. */
const DUNE: PcLibraryFile = {
    id: 'dune-1984',
    kind: 'film',
    title: 'Dune',
    sizeBytes: 10,
    modifiedAt: 1,
    playsHere: true,
};
const PLACE = { durationSeconds: 100, positionSeconds: 42 };

let servers: Server[] = [];

function listen(server: Server): Promise<string> {
    servers.push(server);
    return new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () =>
            resolve(
                `http://127.0.0.1:${(server.address() as AddressInfo).port}`
            )
        )
    );
}

function close(server: Server): Promise<void> {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(() => resolve()));
}

afterEach(async () => {
    await Promise.all(servers.map(close));
    servers = [];
});

/** What this PC serves its films by (`local-film.server.ts`). */
async function fakeDisk() {
    const asked: string[] = [];
    const letGo: string[] = [];
    let answer: 'whole' | 'held' | 'cut' = 'whole';
    const server = createServer((req, res) => {
        const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
        const body = range
            ? BYTES.slice(Number(range[1]), Number(range[2]) + 1)
            : BYTES;
        asked.push(`${req.method} ${req.url}`);
        res.on('close', () => {
            if (!res.writableEnded) letGo.push(`${req.url}`);
        });
        res.writeHead(range ? 206 : 200, {
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
            // Without its length, only the cut itself can say it is cut.
            ...(answer === 'cut' ? {} : { 'Content-Length': body.length }),
            'Content-Type': 'video/x-matroska',
            'X-Disk-Path': 'never-passed',
            ...(range
                ? { 'Content-Range': `bytes ${range[1]}-${range[2]}/10` }
                : {}),
        });
        if (req.method === 'HEAD') return void res.end();
        if (answer === 'whole') return void res.end(body);
        res.write(body.slice(0, 4), () => {
            if (answer === 'cut') res.destroy();
        });
    });
    const origin = await listen(server);
    return {
        asked,
        letGo,
        server,
        now: (next: typeof answer) => (answer = next),
        url: (id: number | string) => `${origin}/film/token-${id}/film.mkv`,
    };
}

type Answer = (
    ask: AudioRelayAsk,
    disk: Awaited<ReturnType<typeof fakeDisk>>
) => HostedAudioRelayAnswer | null;

/** The PC as it is most days: a film there to be opened, one coming down. */
const pcAnswers: Answer = (ask, disk) => {
    switch (ask.kind) {
        case 'films':
            return { id: 1, kind: 'films', films: [FILM] };
        case 'film':
            return { id: 1, kind: 'film', url: disk.url(ask.film) };
        case 'downloads':
            return { id: 1, kind: 'downloads', downloads: [COMING] };
        case 'download':
            return {
                id: 1,
                kind: 'download',
                result: { success: false, reason: 'already-in-progress' },
            };
        case 'library':
            return {
                id: 1,
                kind: 'library',
                contents: {
                    folders: [],
                    reading: true,
                    files: [
                        { ...DUNE, posterUrl: disk.url('poster') },
                        { ...DUNE, id: 'bare' },
                        // Never an address the phone would read elsewhere.
                        { ...DUNE, id: 'odd', posterUrl: 'http://x.example/' },
                    ],
                },
            };
        case 'library-file':
            return { id: 1, kind: 'library-file', url: disk.url(ask.file) };
        case 'library-place':
            return { id: 1, kind: 'library-place', saved: true };
        default:
            return null;
    }
};

async function setUp(answer: Answer = pcAnswers) {
    const disk = await fakeDisk();
    const ask = jest.fn<
        Promise<HostedAudioRelayAnswer | null>,
        [AudioRelayAsk, number?]
    >(async (asked) => answer(asked, disk));
    const films = createHostedPcFilms({ accessToken: CODE, link: { ask } });
    const app = express();
    app.use('/api', films.router);
    const api = `${await listen(createServer(app))}/api`;
    const list = (headers: Record<string, string> = AUTH) =>
        fetch(`${api}/v1/aurora/pc-films`, { headers });
    const open = (id = FILM.id, headers: Record<string, string> = AUTH) =>
        fetch(`${api}/v1/aurora/pc-films/${id}`, { headers, method: 'POST' });
    const downloads = (headers: Record<string, string> = AUTH) =>
        fetch(`${api}/v1/aurora/pc-downloads`, { headers });
    const press = (asked: unknown, headers: Record<string, string> = AUTH) =>
        fetch(`${api}/v1/aurora/pc-downloads`, {
            body: JSON.stringify(asked),
            headers: { ...headers, 'Content-Type': 'application/json' },
            method: 'POST',
        });
    /** « Mes fichiers », and what is asked of one of them. */
    const library = (headers: Record<string, string> = AUTH) =>
        fetch(`${api}/v1/aurora/pc-library`, { headers });
    const file = (
        what: 'open' | 'place',
        body?: unknown,
        headers: Record<string, string> = AUTH
    ) =>
        fetch(`${api}/v1/aurora/pc-library/${DUNE.id}/${what}`, {
            body: JSON.stringify(body),
            headers: { ...headers, 'Content-Type': 'application/json' },
            method: 'POST',
        });
    /** Where the phone's player reads the film it just opened. */
    const opened = async (id = FILM.id) =>
        `${api}${((await (await open(id)).json()) as { path: string }).path}`;
    return {
        api,
        ask,
        disk,
        downloads,
        file,
        library,
        link: films.link,
        list,
        open,
        opened,
        press,
    };
}

/** From another machine of the network (here 127.0.0.2). */
function statusFrom(localAddress: string, url: string): Promise<number> {
    return new Promise((resolve, reject) => {
        request(url, { localAddress }, (response: IncomingMessage) => {
            response.resume();
            resolve(response.statusCode ?? 0);
        })
            .on('error', reject)
            .end();
    });
}

describe("the PC's downloads for its phone (idea 137)", () => {
    it('gives what the PC has now, asked of it each time, behind the code', async () => {
        const { ask, list, open } = await setUp();

        expect((await list({})).status).toBe(401);
        expect((await open(FILM.id, {})).status).toBe(401);
        expect(ask).not.toHaveBeenCalled();

        const answer = await list();
        expect(answer.headers.get('cache-control')).toBe('no-store');
        expect(await answer.json()).toEqual([FILM]);
        await list();
        expect(ask.mock.calls).toEqual([
            [{ kind: 'films' }],
            [{ kind: 'films' }],
        ]);
    });

    it('gives the phone the film, its jumps, and nothing else the PC says of it', async () => {
        const { ask, disk, opened } = await setUp();
        const url = await opened();

        expect(ask).toHaveBeenCalledWith({ kind: 'film', film: FILM.id });
        // The player picks its engine by the extension.
        expect(url).toMatch(
            /\/api\/v1\/aurora\/pc-films\/stream\/[\w-]{24}\/film\.mkv$/
        );
        // A <video> sends no code.
        const whole = await fetch(url);
        expect(whole.status).toBe(200);
        expect(whole.headers.get('content-type')).toBe('video/x-matroska');
        expect(whole.headers.get('content-length')).toBe('10');
        expect(whole.headers.get('accept-ranges')).toBe('bytes');
        expect(whole.headers.get('x-disk-path')).toBeNull();
        expect(await whole.text()).toBe(BYTES);

        const jump = await fetch(url, { headers: { Range: 'bytes=2-4' } });
        expect(jump.status).toBe(206);
        expect(jump.headers.get('content-range')).toBe('bytes 2-4/10');
        expect(await jump.text()).toBe('234');

        const size = await fetch(url, { method: 'HEAD' });
        expect(size.headers.get('content-length')).toBe('10');
        expect(disk.asked).toEqual([
            'GET /film/token-17/film.mkv',
            'GET /film/token-17/film.mkv',
            'HEAD /film/token-17/film.mkv',
        ]);
    });

    it("says what comes down on the PC, and hands it its phone's press as asked, without a place on its disk (idea 143)", async () => {
        const { ask, downloads, press } = await setUp();
        const order = {
            playlistId: 'remote-1',
            xtreamId: 12,
            contentType: 'vod',
            title: 'Synthetic Film',
            url: 'http://synthetic.invalid/movie/u/p/12.mkv',
            subtitles: [],
            headers: { userAgent: 'VLC/3.0' },
        };

        expect((await downloads({})).status).toBe(401);
        expect((await press({ action: 'pause', id: 18 }, {})).status).toBe(401);
        for (const broken of [
            [],
            { action: 'cancel', id: 18 },
            { action: 'pause' },
            { action: 'start' },
            { action: 'start', order: { ...order, url: '' } },
            { action: 'start', order: { ...order, contentType: 'catchup' } },
            // An episode of no series would show on no sheet.
            { action: 'start', order: { ...order, contentType: 'episode' } },
        ])
            expect((await press(broken)).status).toBe(400);
        expect(ask).not.toHaveBeenCalled();

        const answer = await downloads();
        expect(answer.headers.get('cache-control')).toBe('no-store');
        expect(await answer.json()).toEqual([COMING]);
        const pressed = await press({
            action: 'start',
            order: { ...order, downloadFolder: 'C:/elsewhere' },
        });
        expect(await pressed.json()).toEqual({
            success: false,
            reason: 'already-in-progress',
        });
        expect(ask.mock.calls).toEqual([
            [{ kind: 'downloads' }],
            [{ kind: 'download', asked: { action: 'start', order } }],
        ]);
    });

    it('gives the films of its disks, read, jumped in and left as its downloads; their pictures to who has the list (« Mes fichiers »)', async () => {
        const { api, ask, disk, file, library, link } = await setUp();
        expect((await library({})).status).toBe(401);
        expect((await file('open', null, {})).status).toBe(401);
        expect((await file('place', PLACE, {})).status).toBe(401);
        expect((await file('place', { positionSeconds: 4 })).status).toBe(400);
        expect(ask).not.toHaveBeenCalled();

        const answer = await library();
        expect(answer.headers.get('cache-control')).toBe('no-store');
        const said = (await answer.json()) as PcLibraryContents;
        expect(said).toMatchObject({ folders: [], reading: true });
        const [{ posterUrl, ...dune }, bare, odd] = said.files;
        expect(dune).toEqual(DUNE);
        expect(bare).toEqual({ ...DUNE, id: 'bare' });
        expect(odd).toEqual({ ...DUNE, id: 'odd' });

        // An <img> sends no code; a key that was guessed gives nothing.
        const picture = await fetch(`${api}${posterUrl}`);
        expect(picture.status).toBe(200);
        expect(picture.headers.get('cache-control')).toMatch(/max-age/);
        expect(await picture.text()).toBe(BYTES);
        const guessed = `${posterUrl}`.replace(/[\w-]{24}/, 'A'.repeat(24));
        expect((await fetch(`${api}${guessed}`)).status).toBe(404);
        expect(
            (await fetch(`${api}${posterUrl}`.replace(DUNE.id, 'bare'))).status
        ).toBe(404);
        expect(disk.asked).toEqual(['GET /film/token-poster/film.mkv']);

        const { path } = (await (await file('open')).json()) as {
            path: string;
        };
        const jump = await fetch(`${api}${path}`, {
            headers: { Range: 'bytes=2-4' },
        });
        expect(await jump.text()).toBe('234');
        expect((await file('place', { ...PLACE, path: 'C:/' })).status).toBe(
            200
        );
        // The phone's sound relay reads it on the disk, as a download.
        await link.ask({ kind: 'tracks', payload: { url: `${api}${path}` } });
        expect(ask.mock.calls.map(([asked]) => asked)).toEqual([
            { kind: 'library' },
            { kind: 'library-file', file: DUNE.id },
            { kind: 'library-place', file: DUNE.id, place: PLACE },
            { kind: 'tracks', payload: { url: disk.url(DUNE.id) } },
        ]);
    });

    it('says the PC does not answer: the phone plays its film as before', async () => {
        const { downloads, file, library, list, open, press } = await setUp(
            (ask) =>
                // Its database is busy: the phone keeps the list it had.
                ask.kind === 'downloads'
                    ? { id: 1, kind: 'downloads', downloads: null }
                    : ask.kind === 'library'
                      ? { id: 1, kind: 'library', contents: null }
                      : null
        );
        expect((await library()).status).toBe(503);
        expect((await file('open')).status).toBe(503);
        expect((await file('place', PLACE)).status).toBe(503);

        expect((await list()).status).toBe(503);
        expect((await open()).status).toBe(503);
        expect((await downloads()).status).toBe(503);
        expect((await press({ action: 'resume', id: 18 })).status).toBe(503);
    });

    it.each([
        ['a film deleted since', null],
        ['another server', 'http://provider.example/film/x/film.mkv'],
        ['another protocol', 'file://127.0.0.1/film/x/film.mkv'],
        ['something else of this PC', 'http://127.0.0.1:1/audio-relay/x'],
        ['no address at all', 'film.mkv'],
    ])('opens nothing for %s', async (_said, url) => {
        const { open } = await setUp(() => ({ id: 1, kind: 'film', url }));

        expect((await open()).status).toBe(404);
    });

    it('gives a film to the phone that opened it only', async () => {
        const { disk, opened } = await setUp();
        const url = await opened();

        expect(await statusFrom('127.0.0.2', url)).toBe(404);
        const guessed = url.replace(/[\w-]{24}/, 'A'.repeat(24));
        expect((await fetch(guessed)).status).toBe(404);
        expect(disk.asked).toEqual([]);
        expect(await statusFrom('127.0.0.1', url)).toBe(200);
    });

    it('keeps the films last read, the one left longest ago goes', async () => {
        const { opened } = await setUp();
        const urls: string[] = [];
        for (let id = 1; id <= HOSTED_PC_FILMS_OPEN; id++)
            urls.push(await opened(id));
        const status = async (url: string) => {
            const answer = await fetch(url);
            await answer.text();
            return answer.status;
        };

        // The first opened is the one being watched.
        expect(await status(urls[0])).toBe(200);
        const last = await opened(99);

        expect(await status(urls[1])).toBe(404);
        expect(await status(urls[0])).toBe(200);
        expect(await status(urls[2])).toBe(200);
        expect(await status(last)).toBe(200);
    });

    it('lets go of the file when the phone lets go of the film', async () => {
        const { disk, opened } = await setUp();
        const url = await opened();
        disk.now('held');
        const leave = new AbortController();
        const answer = await fetch(url, { signal: leave.signal });
        expect(disk.letGo).toEqual([]);

        leave.abort();
        await expect(answer.text()).rejects.toThrow();
        for (let i = 0; i < 100 && !disk.letGo.length; i++)
            await new Promise((resolve) => setTimeout(resolve, 10));

        expect(disk.letGo).toEqual(['/film/token-17/film.mkv']);
    });

    it('says a film cut in the middle as cut, never as its end', async () => {
        const { disk, opened } = await setUp();
        const url = await opened();
        disk.now('cut');

        await expect(
            fetch(url).then((answer) => answer.text())
        ).rejects.toThrow();

        await close(disk.server);
        servers = servers.filter((server) => server !== disk.server);
        expect((await fetch(url)).status).toBe(502);
    });

    it("has the phone's sound relay and probe read it on the PC's disk", async () => {
        const { ask, disk, link, opened } = await setUp();
        const url = await opened();
        const here = disk.url(FILM.id);
        // The phone knows the PC by its address on the house's network.
        const seen = url.replace('127.0.0.1', '192.168.1.20');
        const other = 'http://provider.example/movie/u/p/3.mkv';
        const gone = seen.replace(/[\w-]{24}/, 'A'.repeat(24));
        ask.mockClear();

        await link.ask({
            kind: 'open',
            payload: { url: seen, userAgent: 'VLC/3.0', convertVideo: true },
        });
        await link.ask({ kind: 'tracks', payload: { url: seen } });
        await link.ask(
            { kind: 'probe', probe: { url: seen, method: 'GET' } },
            9
        );
        for (const kept of [other, gone])
            await link.ask({ kind: 'open', payload: { url: kept } });
        await link.ask({ kind: 'close', token: 'tok' });

        expect(ask.mock.calls).toEqual([
            [
                {
                    kind: 'open',
                    payload: {
                        url: here,
                        userAgent: 'VLC/3.0',
                        convertVideo: true,
                    },
                },
                undefined,
            ],
            [{ kind: 'tracks', payload: { url: here } }, undefined],
            [{ kind: 'probe', probe: { url: here, method: 'GET' } }, 9],
            [{ kind: 'open', payload: { url: other } }, undefined],
            [{ kind: 'open', payload: { url: gone } }, undefined],
            [{ kind: 'close', token: 'tok' }, undefined],
        ]);
    });
});
