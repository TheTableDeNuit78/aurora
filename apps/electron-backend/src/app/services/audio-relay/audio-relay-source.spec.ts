/**
 * 5-REPRISE-RELAYEE-TROIS-DEMANDES-F3 — the lock on its cause, without a
 * clock: how many times a resume and a jump ask the provider, with the
 * bundled ffmpeg; and what the provider and ffmpeg see of the way between
 * them, which must be what they saw without it.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
    existsSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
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
import { AudioRelayServer, type SpawnRelayProcess } from './audio-relay.server';
import { KeptEnds, RELAY_SOURCE_END_BYTES } from './audio-relay-ends';
import { AudioRelayFilms } from './audio-relay-films';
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
    /** Its last reader is gone: nothing is left beside the next one. */
    async empty(): Promise<void> {
        while (this.open > 0) await new Promise((go) => setTimeout(go, 10));
    }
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

/** An element of a .mkv: its id, where it starts, where its content does, its end. */
function element(film: Buffer, at: number) {
    const sizeAt = at + Math.clz32(film[at]) - 23;
    const sizeBytes = Math.clz32(film[sizeAt]) - 23;
    const from = sizeAt + sizeBytes;
    const low = Math.min(sizeBytes, 6);
    const size = film.readUIntBE(from - low, low) % 2 ** (7 * sizeBytes);
    return { id: film.toString('hex', at, sizeAt), at, from, to: from + size };
}

/** So many bytes that say nothing (`Void`), 9 at least. */
function nothing(bytes: number): Buffer {
    const none = Buffer.alloc(bytes);
    none.writeUInt16BE(0xec01);
    none.writeUIntBE(bytes - 9, 3, 6);
    return none;
}

/**
 * ffmpeg's film as mkvmerge writes one: its tags after its table, and the
 * index at its start that says so. All the rest stays where it was.
 */
function tagsLast(film: Buffer): Buffer<ArrayBuffer> {
    const segment = element(film, element(film, 0).to);
    const parts = new Map<string, ReturnType<typeof element>>();
    for (let at = segment.from; at < film.length;) {
        const part = element(film, at);
        if (!parts.has(part.id)) parts.set(part.id, part);
        at = part.to;
    }
    const [info, tracks, tags, table] = [
        '1549a966',
        '1654ae6b',
        '1254c367',
        '1c53bb6b',
    ].map((id) => {
        const part = parts.get(id);
        if (!part) throw new Error(`No ${id} in the film`);
        return part;
    });
    const places = [info, tracks, { ...tags, at: film.length }, table].map(
        ({ id, at }) => {
            const place = (at - segment.from).toString(16).padStart(8, '0');
            return `4dbb8e53ab84${id}53ac84${place}`;
        }
    );
    const index = Buffer.from(`114d9b74c4${places.join('')}`, 'hex');
    const start = Buffer.from(film.subarray(0, segment.from));
    const longer = film.length + tags.to - tags.at;
    start.writeUIntBE(longer - segment.from, segment.from - 6, 6);
    return Buffer.concat([
        start,
        index,
        nothing(info.at - segment.from - index.length),
        film.subarray(info.at, tags.at),
        nothing(tags.to - tags.at),
        film.subarray(tags.to),
        film.subarray(tags.at, tags.to),
    ]);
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

    it('is for a film in one file, a raw .ts too, never a list or a proxy', () => {
        expect(keepsSourceEnds('http://p/movie/u/p/1.mkv', '')).toBe(true);
        expect(keepsSourceEnds('https://p/movie/u/p/1.MP4?t=1', '')).toBe(true);
        expect(keepsSourceEnds('http://p/movie/u/p/1.m3u8', '')).toBe(false);
        expect(keepsSourceEnds('http://p/movie/u/p/1.ts', '')).toBe(true);
        const again = 'http://p/streaming/timeshift.php?stream=1';
        expect(keepsSourceEnds(again, '')).toBe(true);
        expect(keepsSourceEnds(`${again}&extension=ts`, '')).toBe(true);
        expect(keepsSourceEnds(`${again}&extension=m3u8`, '')).toBe(false);
        expect(keepsSourceEnds('http://p/live/u/p/1', '')).toBe(false);
        expect(keepsSourceEnds('http://p/get?f=1.mkv', '')).toBe(false);
        expect(keepsSourceEnds('http://p/1.mkv', 'http://proxy:80')).toBe(
            false
        );
    });

    // 5-REPRISE-TABLE-AVANT-ETIQUETTES-F4.
    it('keeps a table read after the tags that follow it, not the end of a film played to it', () => {
        const total = RELAY_SOURCE_END_BYTES + 1_000_000;
        const ends = new KeptEnds();
        ends.is(total);
        const tail = () => Buffer.concat(ends.toKeep()?.tail ?? []);
        ends.add(0, Buffer.alloc(10));
        ends.add(total - 10, Buffer.alloc(10, 2));
        expect(tail()).toHaveLength(10);
        // The film, played from its start to its end: nothing more is kept.
        for (let at = 0; at < total; at += 1_000_000) {
            const left = Math.min(1_000_000, total - at);
            ends.add(at, Buffer.alloc(left), 0);
        }
        expect(tail()).toHaveLength(10);
        // Its table, in two pieces, up to the tags.
        ends.add(total - 100, Buffer.alloc(50, 1));
        expect(tail()).toHaveLength(10);
        ends.add(total - 50, Buffer.alloc(45, 1), total - 100);
        expect(tail().toString('hex')).toBe('01'.repeat(95) + '02'.repeat(5));
        expect(Buffer.concat(ends.read(total - 100)).equals(tail())).toBe(true);
    });

    // 5-REPRISE-RELAYEE-PISTES-RELUES-F4.
    it('keeps the last films read on the disk, never one cut short nor under its address', async () => {
        const kept = mkdtempSync(join(tmpdir(), 'aurora-relay-films-'));
        try {
            const films = new AudioRelayFilms(() => kept, 2);
            const film = (byte: number) => ({
                inspection: { verdict: 'relay' as const, durationSeconds: 60 },
                ends: {
                    total: 1000,
                    type: 'video/x-matroska',
                    head: [Buffer.alloc(3, byte), Buffer.alloc(2, byte)],
                    tail: [Buffer.alloc(4, byte)],
                },
            });
            // Their dates tell which one was read last.
            const later = () => new Promise((wait) => setTimeout(wait, 30));
            for (const id of [1, 2]) {
                await films.keep(`${filmUrl}?id=${id}`, film(id));
                await later();
            }
            const headOf = async (id: number) => {
                const found = await films.read(`${filmUrl}?id=${id}`);
                await later();
                return found && Buffer.concat(found.ends.head).toString('hex');
            };
            expect(await headOf(1)).toBe('0101010101');
            await films.keep(`${filmUrl}?id=3`, film(3));
            expect(await headOf(2)).toBeNull();
            expect(await headOf(1)).toBe('0101010101');
            expect(await headOf(3)).toBe('0303030303');

            // Played again from 0, its table is not read, or only the tags after
            // it: the one kept stays, unless the film is another.
            const tailOnceReplayed = async (total: number, tail: Buffer[]) => {
                const url = `${filmUrl}?id=3`;
                const { inspection, ends } = film(3);
                await films.keep(url, {
                    inspection,
                    ends: { ...ends, total, tail },
                });
                const found = await films.read(url);
                return Buffer.concat(found?.ends.tail ?? []).toString('hex');
            };
            const tags = Buffer.alloc(1, 3);
            expect(await tailOnceReplayed(1000, [])).toBe('03030303');
            expect(await tailOnceReplayed(1000, [tags])).toBe('03030303');
            expect(await tailOnceReplayed(2000, [tags])).toBe('03');

            const names = readdirSync(kept);
            expect(names).toHaveLength(2);
            for (const name of names) {
                expect(name).toMatch(/^[0-9a-f]{64}$/);
                const file = join(kept, name);
                const bytes = readFileSync(file);
                expect(bytes.includes('film.mkv')).toBe(false);
                writeFileSync(file, bytes.subarray(0, -1));
            }
            expect(await headOf(1)).toBeNull();
            await films.forget(`${filmUrl}?id=3`);
            expect(readdirSync(kept)).toHaveLength(1);
        } finally {
            rmSync(kept, { recursive: true, force: true });
        }
    });

    describe('with the bundled ffmpeg', () => {
        let folder = '';
        let film = Buffer.alloc(0);
        /** The same film as an MP4, its table at the end. */
        let mp4 = Buffer.alloc(0);
        /** The same film as mkvmerge writes it. */
        let merged = Buffer.alloc(0);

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
            merged = tagsLast(film);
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
            provider.film = film;
            if (url.endsWith('.mp4')) provider.film = mp4;
            if (url.endsWith('/merged.mkv')) provider.film = merged;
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

        it('5-REPRISE-TABLE-AVANT-ETIQUETTES-F4: asks once for a jump in a film whose tags come after its table, the same bytes out', async () => {
            const url = filmUrl.replace('film.mkv', 'merged.mkv');
            const before = await play(url, [40, 20], false);
            const now = await play(url, [40, 20], true);
            // ffmpeg does read the tags as it opens the film, before the table.
            expect(before.asked[0]).toContain(film.length);
            now.bodies.forEach((body, run) => {
                expect(body.length).toBe(2e5);
                expect(body.equals(before.bodies[run])).toBe(true);
            });
            expect(now.asked.slice(1).map((from) => from.length)).toEqual([
                2, 1,
            ]);
        }, 60000);

        it('5-REPRISE-RELAYEE-PISTES-RELUES-F4: asks for its place alone when a film closed is resumed, the same bytes out, and answers 502 when it is refused or another film', async () => {
            const before = await play(filmUrl, [40], false);
            const films = new AudioRelayFilms(() => join(folder, 'kept'));
            const relayed = () =>
                new AudioRelayServer({
                    binary: () => FFMPEG,
                    everyAudioTrack: true,
                    sources: unhurried(),
                    films,
                });
            const source = { url: filmUrl };

            const first = relayed();
            const listed = await first.inspectDetails(source);
            const opened = await first.open(source, 1);
            first.remember(opened?.token ?? '', listed);
            await read(`${opened?.url}?start=40`, {}, 2e5);
            first.shutdown();

            /** Another run of the app: nothing of the film in memory. */
            const resume = async () => {
                const relay = relayed();
                provider.asked = [];
                try {
                    expect(await relay.recall(source)).toEqual(listed);
                    const again = await relay.open(source, 1);
                    const from = `${again?.url}?start=40`;
                    const { status, body } = await read(from, {}, 2e5);
                    return { status, body, asked: provider.asked.length };
                } finally {
                    relay.shutdown();
                }
            };
            const resumed = await resume();
            expect(resumed.asked).toBe(1);
            expect(resumed.body.subarray(0, 2e5).equals(before.bodies[0])).toBe(
                true
            );

            provider.instead = (_req, res) => {
                res.writeHead(403).end('no');
                return true;
            };
            expect((await resume()).status).toBe(502);
            // The same address, another film: never the head of the first.
            provider.instead = () => false;
            provider.film = Buffer.concat([film, Buffer.alloc(9)]);
            expect((await resume()).status).toBe(502);
        }, 60000);

        // DEFAUT-REPLAY-SON-AC3-F7: ffmpeg alone opens each of its connections
        // before it closes the last; refused the end of a `.ts`, it makes a
        // length up (6 s for 60).
        it('reads a raw .ts on an account of one place, the same bytes out; its end refused, it plays from 0 and says no length', async () => {
            const file = join(folder, 'film.ts');
            const copied = spawnSync(
                FFMPEG as string,
                // prettier-ignore
                ['-loglevel', 'error', '-y', '-i', join(folder, 'film.mkv'), '-c', 'copy', file],
                { windowsHide: true }
            );
            expect(copied.status).toBe(0);
            const raw = readFileSync(file);
            provider.film = raw;
            provider.type = 'video/mp2t';
            const url = filmUrl.replace(
                'film.mkv',
                'timeshift/u/p/1/2026-12-26:15-57/7.ts'
            );
            // 5-ESSAI-RELAIS-TS-UNE-PLACE-828-INSTABLE-F2: an ffmpeg long to
            // go, as on a busy machine; the next one asks for its place then.
            const longToGo: SpawnRelayProcess = (binary, args, extra = 0) => {
                const child = spawn(binary, args, {
                    windowsHide: true,
                    stdio: [
                        'ignore',
                        'pipe',
                        'pipe',
                        ...Array(extra).fill('pipe'),
                    ],
                });
                const kill = child.kill.bind(child);
                child.kill = () => !!setTimeout(kill, 1000);
                return child;
            };
            const relayed = (kept: boolean) =>
                new AudioRelayServer({
                    binary: () => FFMPEG,
                    endsWhenCut: true,
                    spawnProcess: longToGo,
                    ...(kept
                        ? {
                              sources: unhurried(),
                              films: new AudioRelayFilms(() =>
                                  join(folder, 'raw')
                              ),
                          }
                        : {}),
                });
            /** The start of the film, then its 20th second. */
            const starts = async (relay: AudioRelayServer) => {
                const opened = await relay.open({ url }, 1);
                const bodies: Buffer[] = [];
                for (const start of [0, 20]) {
                    const from = `${opened?.url}?start=${start}`;
                    const { status, body } = await read(from, {}, 2e5);
                    expect(status).toBe(200);
                    bodies.push(body.subarray(0, 2e5));
                }
                return bodies;
            };
            const refuseWhen = (refused: (asked: Asked) => boolean) => {
                provider.asked = [];
                provider.instead = (_req, res) => {
                    const asked = provider.asked[provider.asked.length - 1];
                    return refused(asked) && !!res.writeHead(403).end('no');
                };
            };
            const alone = relayed(false);
            const before = await starts(alone).finally(() => alone.shutdown());
            // 5-INSTABLE-JEST-RELAIS-TS-DUREE-NULLE-F6: its ffmpeg is long to go
            // too; its place still taken, the listing below was refused.
            await provider.empty();

            refuseWhen(({ beside }) => beside > 0);
            const now = relayed(true);
            try {
                const listed = await now.inspectDetails({ url });
                expect(listed.durationSeconds).toBeCloseTo(60, 0);
                const [first, second] = await starts(now);
                expect(first.equals(before[0])).toBe(true);
                expect(second.equals(before[1])).toBe(true);
                expect(provider.asked.every((one) => !one.beside)).toBe(true);
            } finally {
                now.shutdown();
            }

            refuseWhen(({ from }) => from > raw.length / 2);
            const refused = relayed(true);
            try {
                const listed = await refused.inspectDetails({ url });
                expect(listed.verdict).toBe('relay');
                expect(listed.durationSeconds).toBeNull();
                const opened = await refused.open({ url }, 1);
                refused.remember(opened?.token ?? '', listed);
                const played = await read(`${opened?.url}`, {}, 2e5);
                expect(played.body.subarray(0, 2e5).equals(before[0])).toBe(
                    true
                );
                // Listed again at its next opening: its end may be given then.
                await refused.close(opened?.token ?? '');
                expect(await refused.recall({ url })).toBeNull();
            } finally {
                refused.shutdown();
            }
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
