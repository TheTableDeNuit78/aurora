/**
 * 5-REPRISE-RELAYEE-TROIS-DEMANDES-F3 — the lock on its cause, without a
 * clock: how many times a resume and a jump ask the provider, with the
 * bundled ffmpeg; and what the provider and ffmpeg see of the way between
 * them, which must be what they saw without it.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import {
    createServer,
    get,
    type IncomingHttpHeaders,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { AudioRelayServer } from './audio-relay.server';
import {
    keepsSourceEnds,
    RELAY_SOURCE_PREFIX,
    RelaySources,
} from './audio-relay-source';

const FFMPEG = ffmpegPath && existsSync(ffmpegPath) ? ffmpegPath : null;

interface Asked {
    readonly path: string;
    readonly from: number;
    readonly headers: IncomingHttpHeaders;
    /** Connections still open at the provider when this one came. */
    readonly beside: number;
}

function listen(server: Server): Promise<number> {
    return new Promise((ready) =>
        server.listen(0, '127.0.0.1', () =>
            ready((server.address() as AddressInfo).port)
        )
    );
}

/** A provider: `film` in 32 KB pieces, 2 ms apart, so a reader can leave. */
class Provider {
    film = Buffer.alloc(0);
    type = 'video/x-matroska';
    asked: Asked[] = [];
    /** Answers instead of the film, when it returns true. */
    instead: (req: IncomingMessage, res: ServerResponse) => boolean = () =>
        false;
    private open = 0;
    readonly server = createServer((req, res) => {
        const range = /bytes=(\d+)-/.exec(req.headers.range ?? '');
        const from = range ? Number(range[1]) : 0;
        this.asked.push({
            path: req.url ?? '',
            from,
            headers: req.headers,
            beside: this.open,
        });
        this.open++;
        res.once('close', () => this.open--);
        if (this.instead(req, res)) return;
        const { film } = this;
        res.writeHead(range ? 206 : 200, {
            'Content-Type': this.type,
            'Accept-Ranges': 'bytes',
            'Content-Length': film.length - from,
            ...(range
                ? {
                      'Content-Range': `bytes ${from}-${film.length - 1}/${film.length}`,
                  }
                : {}),
        });
        let at = from;
        const next = () => {
            if (res.destroyed) return;
            if (at >= film.length) return void res.end();
            res.write(film.subarray(at, (at += 32768)));
            setTimeout(next, 2);
        };
        next();
    });
}

/** A panel that answers a film's address by a redirect to `place`. */
function leadTo(place: string): Provider['instead'] {
    return (req, res) => {
        if (req.url !== '/film.mkv') return false;
        res.writeHead(302, { Location: place }).end();
        return true;
    };
}

interface Answer {
    readonly status: number;
    readonly headers: IncomingHttpHeaders;
    readonly body: Buffer;
    /** The connection was cut before the length announced. */
    readonly cut: boolean;
}

/** Reads `url`, and leaves once `enough` bytes came. */
function read(
    url: string,
    headers: Record<string, string> = {},
    enough = Infinity
): Promise<Answer> {
    return new Promise((done, fail) => {
        get(url, { headers, agent: false }, (res) => {
            const chunks: Buffer[] = [];
            let size = 0;
            const end = (cut: boolean) =>
                done({
                    status: res.statusCode ?? 0,
                    headers: res.headers,
                    body: Buffer.concat(chunks),
                    cut,
                });
            res.on('data', (chunk: Buffer) => {
                chunks.push(chunk);
                size += chunk.length;
                if (size < enough) return;
                res.destroy();
                end(false);
            });
            res.once('end', () => end(false));
            res.once('error', () => end(size < enough));
        }).once('error', fail);
    });
}

describe('what a relayed film keeps of its two ends', () => {
    let provider: Provider;
    let filmUrl = '';

    beforeEach(async () => {
        provider = new Provider();
        filmUrl = `http://127.0.0.1:${await listen(provider.server)}/film.mkv`;
    });

    afterEach(async () => {
        provider.server.closeAllConnections();
        await new Promise((closed) => provider.server.close(closed));
    });

    describe('the way alone', () => {
        let sources: RelaySources;
        let way: Server;
        let base = '';

        beforeEach(async () => {
            provider.film = Buffer.alloc(600_000);
            for (let i = 0; i < provider.film.length; i++)
                provider.film[i] = (i * 31 + (i >> 8)) & 255;
            sources = new RelaySources(undefined, 0, [10, 20]);
            way = createServer((req, res) =>
                sources.handle(
                    (req.url ?? '').slice(RELAY_SOURCE_PREFIX.length),
                    req,
                    res
                )
            );
            base = `http://127.0.0.1:${await listen(way)}`;
        });

        afterEach(async () => {
            sources.clear();
            way.closeAllConnections();
            await new Promise((closed) => way.close(closed));
        });

        it('gives the same bytes and the same answer, kept or not', async () => {
            const road = base + sources.road(filmUrl).path;
            const straight = await read(filmUrl, { Range: 'bytes=0-' });
            const first = await read(road, { Range: 'bytes=0-' });
            const second = await read(road, { Range: 'bytes=0-' });
            for (const answer of [first, second]) {
                expect(answer.status).toBe(206);
                expect(answer.body.equals(straight.body)).toBe(true);
                for (const name of [
                    'content-type',
                    'content-length',
                    'content-range',
                    'accept-ranges',
                ])
                    expect(answer.headers[name]).toBe(straight.headers[name]);
            }
            // Straight, then the first: the second asked for nothing.
            expect(provider.asked).toHaveLength(2);
        });

        it("hands on ffmpeg's own headers, and nothing of its own", async () => {
            const road = base + sources.road(filmUrl).path;
            await read(road, {
                Range: 'bytes=5-',
                'User-Agent': 'the playlist',
                Referer: 'http://panel/',
                Origin: 'http://panel',
                Accept: '*/*',
            });
            expect(provider.asked[0].from).toBe(5);
            expect(provider.asked[0].headers).toMatchObject({
                range: 'bytes=5-',
                'user-agent': 'the playlist',
                referer: 'http://panel/',
                origin: 'http://panel',
                accept: '*/*',
            });
        });

        it('closes its connection before it opens the next', async () => {
            const road = base + sources.road(filmUrl).path;
            const long = read(road, { Range: 'bytes=0-' });
            while (provider.asked.length === 0)
                await new Promise((wait) => setTimeout(wait, 5));
            await read(road, { Range: 'bytes=500000-' }, 1000);
            expect((await long).cut).toBe(true);
            expect(provider.asked.map((asked) => asked.beside)).toEqual([0, 0]);
        });

        /** A start of ffmpeg at `from`: the addresses it asked the provider. */
        async function startAt(from: number): Promise<string[]> {
            provider.asked = [];
            const road = base + sources.road(filmUrl).path;
            const { body } = await read(road, { Range: `bytes=${from}-` }, 999);
            const same = provider.film.subarray(from, from + body.length);
            expect(body.equals(same)).toBe(true);
            return provider.asked.map((asked) => asked.path);
        }

        it('follows a redirect once for a film, again once it is forgotten', async () => {
            provider.instead = leadTo('/token/film.mkv');
            const road = base + sources.road(filmUrl).path;
            await read(road, { Range: 'bytes=300000-' }, 1000);
            await read(road, { Range: 'bytes=200000-' }, 1000);
            expect(provider.asked.map((asked) => asked.path)).toEqual([
                '/film.mkv',
                '/token/film.mkv',
                '/token/film.mkv',
            ]);
            expect(await startAt(100_000)).toEqual(['/token/film.mkv']);
            sources.forget(filmUrl);
            const again = ['/film.mkv', '/token/film.mkv'];
            expect(await startAt(100_000)).toEqual(again);
        });

        it.each<[string, (res: ServerResponse) => unknown]>([
            ['refuses', (res) => res.writeHead(403).end('no')],
            ['says nothing', () => undefined],
            [
                'gives another film',
                (res) =>
                    res
                        .writeHead(206, {
                            'Content-Range': 'bytes 200000-699999/700000',
                        })
                        .end('another'),
            ],
        ])(
            "asks the film's address again, for good, when the one it led to %s",
            async (_what, gone) => {
                sources = new RelaySources(undefined, 0, [10, 20], 200);
                provider.instead = leadTo('/token/film.mkv');
                await startAt(300_000);
                const elsewhere = leadTo('/other/film.mkv');
                provider.instead = (req, res) => {
                    if (req.url !== '/token/film.mkv')
                        return elsewhere(req, res);
                    gone(res);
                    return true;
                };
                const again = ['/film.mkv', '/other/film.mkv'];
                const met = await startAt(200_000);
                expect(met).toEqual(['/token/film.mkv', ...again]);
                expect(provider.asked[2].beside).toBe(0);
                expect(await startAt(100_000)).toEqual(again);
            }
        );

        it('keeps where the film is when ffmpeg leaves before the answer', async () => {
            const led = leadTo('/token/film.mkv');
            provider.instead = led;
            await startAt(300_000);
            const left = new Promise((closed) => {
                provider.instead = (_req, res) => !!res.once('close', closed);
            });
            provider.asked = [];
            const leaving = get(base + sources.road(filmUrl).path, {
                headers: { Range: 'bytes=200000-' },
                agent: false,
            }).on('error', () => undefined);
            while (provider.asked.length === 0)
                await new Promise((wait) => setTimeout(wait, 5));
            leaving.destroy();
            await left;
            provider.instead = led;
            expect(await startAt(100_000)).toEqual(['/token/film.mkv']);
        });

        it("asks the film's address each time while its length is unknown", async () => {
            const led = leadTo('/token/film.mkv');
            provider.instead = (req, res) =>
                led(req, res) || !!res.writeHead(200).end(provider.film);
            const each = ['/film.mkv', '/token/film.mkv'];
            expect(await startAt(0)).toEqual(each);
            expect(await startAt(0)).toEqual(each);
        });

        it('hands on a refusal as it is, and keeps nothing of it', async () => {
            provider.instead = (_req, res) => {
                res.writeHead(403).end('no');
                return true;
            };
            const road = base + sources.road(filmUrl).path;
            expect((await read(road, { Range: 'bytes=0-' })).status).toBe(403);
            provider.instead = () => false;
            const after = await read(road, { Range: 'bytes=0-' });
            expect(after.body.equals(provider.film)).toBe(true);
        });

        it('sends ffmpeg to the address of a film that is a list', async () => {
            provider.film = Buffer.from('#EXTM3U\n#EXTINF:4,\nfilm0.ts\n');
            for (let run = 0; run < 2; run++) {
                const road = base + sources.road(filmUrl).path;
                const answer = await read(road, { Range: 'bytes=0-' });
                expect(answer.status).toBe(302);
                expect(answer.headers.location).toBe(filmUrl);
            }
            // Known from then on: its next start does not ask for it here.
            expect(provider.asked).toHaveLength(1);
        });

        it('lets ffmpeg judge a certificate that is not taken here', async () => {
            // The test certificate of web-backend, which no authority signed.
            const file = join(
                __dirname,
                '../../../../../web-backend/src/app/testing/provider-test'
            );
            const secure = createHttpsServer(
                {
                    cert: readFileSync(`${file}.pem`),
                    key: readFileSync(`${file}.key`),
                },
                (_req, res) => res.end('never read')
            );
            const met = jest.fn();
            secure.on('connection', met);
            const url = `https://127.0.0.1:${await listen(secure)}/film.mkv`;
            try {
                for (let run = 0; run < 2; run++) {
                    const road = base + sources.road(url).path;
                    const answer = await read(road, { Range: 'bytes=0-' });
                    expect(answer.status).toBe(302);
                    expect(answer.headers.location).toBe(url);
                }
                expect(met).toHaveBeenCalledTimes(1);
            } finally {
                secure.closeAllConnections();
                await new Promise((closed) => secure.close(closed));
            }
        });

        /** The film's head kept, then its provider refuses `times`. */
        async function headThenRefusals(times: number, lost?: () => void) {
            const range = { Range: 'bytes=0-' };
            await read(base + sources.road(filmUrl).path, range, 100_000);
            provider.asked = [];
            provider.instead = (_req, res) => {
                if (provider.asked.length > times) return false;
                res.writeHead(403).end('no');
                return true;
            };
            return base + sources.road(filmUrl, lost).path;
        }

        it('asks again for what follows the head, refused twice', async () => {
            const lost = jest.fn();
            const road = await headThenRefusals(2, lost);
            const { body } = await read(road, { Range: 'bytes=0-' });
            expect(body.equals(provider.film)).toBe(true);
            expect(provider.asked).toHaveLength(3);
            expect(lost).not.toHaveBeenCalled();
        });

        it('cuts ffmpeg once what follows the head is refused three times', async () => {
            const road = await headThenRefusals(Infinity);
            expect((await read(road, { Range: 'bytes=0-' })).cut).toBe(true);
            expect(provider.asked).toHaveLength(3);
        });

        it('says a place refused lost, once the film is open, before ffmpeg hears of it', async () => {
            const lost = jest.fn();
            const road = await headThenRefusals(Infinity, lost);
            await read(road, { Range: 'bytes=0-' }, 1000);
            const place = await read(road, { Range: 'bytes=500000-' });
            expect(place.status).toBe(502);
            expect(lost).toHaveBeenCalledTimes(1);
        });

        it('says 502 at once when the provider lets no one in', async () => {
            const closed = createServer();
            const port = await listen(closed);
            await new Promise((done) => closed.close(done));
            const url = `http://127.0.0.1:${port}/film.mkv`;
            const road = base + sources.road(url).path;
            expect((await read(road)).status).toBe(502);
        });

        it('cuts ffmpeg when the provider cuts, without asking again', async () => {
            provider.instead = (_req, res) => {
                res.writeHead(206, {
                    'Content-Length': provider.film.length,
                    'Content-Range': `bytes 0-${provider.film.length - 1}/${provider.film.length}`,
                });
                res.write(provider.film.subarray(0, 50_000), () =>
                    res.destroy()
                );
                return true;
            };
            const road = base + sources.road(filmUrl).path;
            expect((await read(road, { Range: 'bytes=0-' })).cut).toBe(true);
            expect(provider.asked).toHaveLength(1);
        });

        it('lets go of a film whose length changed', async () => {
            const road = base + sources.road(filmUrl).path;
            await read(road, { Range: 'bytes=0-' }, 100_000);
            provider.film = Buffer.alloc(700_000, 7);
            expect((await read(road, { Range: 'bytes=0-' })).cut).toBe(true);
            const again = await read(road, { Range: 'bytes=0-' });
            expect(again.body.equals(provider.film)).toBe(true);
        });

        it('answers no one once its run is over', async () => {
            const road = sources.road(filmUrl);
            road.close();
            expect((await read(base + road.path)).status).toBe(404);
            expect(provider.asked).toHaveLength(0);
        });
    });

    it('is for a film in one file, never a list, a .ts or a proxy', () => {
        expect(keepsSourceEnds('http://p/movie/u/p/1.mkv', '')).toBe(true);
        expect(keepsSourceEnds('https://p/movie/u/p/1.MP4?t=1', '')).toBe(true);
        expect(keepsSourceEnds('http://p/movie/u/p/1.m3u8', '')).toBe(false);
        expect(keepsSourceEnds('http://p/movie/u/p/1.ts', '')).toBe(false);
        expect(keepsSourceEnds('http://p/live/u/p/1', '')).toBe(false);
        expect(keepsSourceEnds('http://p/get?f=1.mkv', '')).toBe(false);
        expect(keepsSourceEnds('http://p/1.mkv', 'http://proxy:80')).toBe(
            false
        );
    });

    describe('with the bundled ffmpeg', () => {
        let folder = '';
        let film = Buffer.alloc(0);
        /** The same film as an MP4, its table at the end. */
        let mp4 = Buffer.alloc(0);

        beforeAll(() => {
            expect(FFMPEG).toBeTruthy();
            folder = mkdtempSync(join(tmpdir(), 'aurora-relay-source-'));
            const file = join(folder, 'film.mkv');
            // prettier-ignore
            const made = spawnSync(FFMPEG as string, [
                '-hide_banner', '-loglevel', 'error', '-y',
                '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25',
                '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
                '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '12',
                '-pix_fmt', 'yuv420p', '-g', '100', '-keyint_min', '100',
                '-sc_threshold', '0', '-c:a', 'ac3', file,
            ], { windowsHide: true });
            expect(made.status).toBe(0);
            film = readFileSync(file);
            const copy = join(folder, 'film.mp4');
            const copied = spawnSync(
                FFMPEG as string,
                ['-loglevel', 'error', '-i', file, '-c', 'copy', copy],
                { windowsHide: true }
            );
            expect(copied.status).toBe(0);
            mp4 = readFileSync(copy);
        }, 60000);

        afterAll(() => {
            if (folder) rmSync(folder, { recursive: true, force: true });
        });

        /** Long enough, on any machine, for ffmpeg to jump and a film to answer. */
        const unhurried = () =>
            new RelaySources(undefined, 3000, undefined, 9000);

        /** The listing, then each start: what each asked, and its bytes. */
        async function play(url: string, starts: number[], kept: boolean) {
            provider.film = url.endsWith('.mp4') ? mp4 : film;
            const relay = new AudioRelayServer({
                binary: () => FFMPEG,
                everyAudioTrack: true,
                ...(kept ? { sources: unhurried() } : {}),
            });
            const asked: number[][] = [];
            const bodies: Buffer[] = [];
            const since = () => {
                asked.push(provider.asked.map((one) => one.from));
                provider.asked = [];
            };
            try {
                const listed = await relay.inspectDetails({ url });
                expect(listed.verdict).toBe('relay');
                since();
                const opened = await relay.open({ url }, 1);
                for (const start of starts) {
                    const from = `${opened?.url}?start=${start}`;
                    const { body } = await read(from, {}, 2e5);
                    bodies.push(body.subarray(0, 2e5));
                    since();
                }
                return { asked, bodies };
            } finally {
                relay.shutdown();
            }
        }

        it('asks once for a jump, the same bytes out', async () => {
            const before = await play(filmUrl, [40, 20], false);
            const now = await play(filmUrl, [40, 20], true);
            now.bodies.forEach((body, run) =>
                expect(body.equals(before.bodies[run])).toBe(true)
            );
            // The listing asks as before; the resume, for the table and the
            // place; the jump, for the place alone — though the resume's own
            // place is in the last 8 MB of this film, where the table is kept.
            expect(before.asked[1].length).toBeGreaterThanOrEqual(3);
            expect(now.asked.map((from) => from.length)).toEqual([
                before.asked[0].length,
                2,
                1,
            ]);
            // A panel that leads elsewhere is asked where once, at the listing.
            provider.instead = leadTo('/token/film.mkv');
            const led = await play(filmUrl, [40, 20], true);
            led.bodies.forEach((body, run) =>
                expect(body.equals(before.bodies[run])).toBe(true)
            );
            expect(led.asked.map((from) => from.length)).toEqual([
                before.asked[0].length + 1,
                2,
                1,
            ]);
        }, 60000);

        // ffmpeg, refused a place of a film it holds open, reads on from where
        // it was: the film played its start for the second asked.
        it('answers a jump refused by a 502, never by another second', async () => {
            provider.film = film;
            const relay = new AudioRelayServer({
                binary: () => FFMPEG,
                sources: new RelaySources(undefined, 3000),
            });
            try {
                await relay.inspectDetails({ url: filmUrl });
                const opened = await relay.open({ url: filmUrl }, 1);
                provider.instead = (_req, res) => {
                    res.writeHead(403).end('no');
                    return true;
                };
                const jump = await read(`${opened?.url}?start=40`);
                expect(jump.status).toBe(502);
                expect(jump.body).toHaveLength(0);
            } finally {
                relay.shutdown();
            }
        }, 60000);

        it('asks the provider again for a film it was told to forget', async () => {
            provider.film = film;
            const relay = new AudioRelayServer({
                binary: () => FFMPEG,
                sources: new RelaySources(undefined, 3000),
            });
            const listed = async () =>
                (await relay.inspectDetails({ url: filmUrl })).verdict;
            try {
                expect(await listed()).toBe('relay');
                provider.instead = (req) => !!req.socket.destroy();
                // Its head is kept: the listing hears nothing of the provider.
                expect(await listed()).toBe('relay');
                relay.forget({ url: filmUrl });
                expect(await listed()).toBe('unknown');
            } finally {
                relay.shutdown();
            }
        }, 60000);

        // A panel whose film address leads to an HLS list elsewhere: the list's
        // own addresses start from there, not from this server.
        it('plays a film whose address leads to a list, as without it', async () => {
            // prettier-ignore
            const cut = spawnSync(FFMPEG as string, [
                '-loglevel', 'error', '-i', join(folder, 'film.mkv'),
                '-c', 'copy', '-f', 'hls', '-hls_time', '4',
                '-hls_playlist_type', 'vod', join(folder, 'list.m3u8'),
            ], { windowsHide: true });
            expect(cut.status).toBe(0);
            provider.instead = (req, res) => {
                const part = /^\/elsewhere\/([\w.]+)$/.exec(req.url ?? '')?.[1];
                if (!part) {
                    const Location = '/elsewhere/list.m3u8';
                    res.writeHead(302, { Location }).end();
                    return true;
                }
                provider.film = readFileSync(join(folder, part));
                // ffmpeg takes a list by its name or its type; the name is the
                // one of the film.
                provider.type = part.endsWith('.m3u8')
                    ? 'application/vnd.apple.mpegurl'
                    : 'video/mp2t';
                return false;
            };
            const before = await play(filmUrl, [20], false);
            const now = await play(filmUrl, [20], true);
            expect(before.bodies[0].length).toBe(2e5);
            expect(now.bodies[0].equals(before.bodies[0])).toBe(true);
        }, 60000);

        it('reads the table of an MP4 once, at the listing', async () => {
            const url = filmUrl.replace('.mkv', '.mp4');
            const before = await play(url, [0, 40], false);
            const now = await play(url, [0, 40], true);
            now.bodies.forEach((body, run) =>
                expect(body.equals(before.bodies[run])).toBe(true)
            );
            const table = before.asked[0][1];
            expect(table).toBeGreaterThan(mp4.length / 2);
            for (const starts of before.asked.slice(1))
                expect(starts).toContain(table);
            for (const starts of now.asked.slice(1)) {
                expect(starts).not.toContain(table);
                expect(starts.length).toBeLessThanOrEqual(1);
            }
        }, 60000);
    });
});
