import { once } from 'node:events';
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
    cancelSpeedTest,
    measureDownloadSpeed,
    SPEED_TEST_MAX_BYTES,
    speedTestRequest,
    type SpeedTestMeasure,
} from './download-speed-test';
import type { DownloadsDatabase } from './download-task';

// « Tester le débit » (Hugo, 17 Nov 2026 at 03:37 and 11:12): a bounded read
// of a provider file, through the download's validated request.
describe('download speed test', () => {
    let server: ReturnType<typeof createServer>;
    let handler: (req: IncomingMessage, res: ServerResponse) => void;
    let url: string;

    beforeEach(async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        handler = (_req, res) => res.end();
        server = createServer((req, res) => handler(req, res));
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/movie.mkv`;
    });

    afterEach(async () => {
        const closed = new Promise<void>((resolve) =>
            server.close(() => resolve())
        );
        server.closeAllConnections();
        await closed;
        jest.restoreAllMocks();
    });

    it('asks for 40 MB at most, unencoded, with the stored headers, and names the server', async () => {
        const seen: IncomingMessage['headers'][] = [];
        handler = (req, res) => {
            seen.push(req.headers);
            res.writeHead(206, { Server: 'synthetic-edge' });
            res.end(Buffer.alloc(2 * 1024 * 1024));
        };

        const measured = await measureDownloadSpeed(url, {
            'User-Agent': 'Synthetic Player',
        });

        expect(seen).toHaveLength(1);
        expect(seen[0].range).toBe(`bytes=0-${SPEED_TEST_MAX_BYTES - 1}`);
        expect(seen[0]['accept-encoding']).toBe('identity');
        expect(seen[0]['user-agent']).toBe('Synthetic Player');
        expect(measured.bytes).toBe(2 * 1024 * 1024);
        expect(measured.server).toBe('synthetic-edge');
        expect(measured.seconds).toBeGreaterThan(0);
    });

    it('falls back to the host when the provider hides its server', async () => {
        handler = (_req, res) => {
            res.removeHeader('Server');
            res.end('abc');
        };

        const measured = await measureDownloadSpeed(url);

        expect(measured.server).toBe(new URL(url).host);
    });

    it('stops reading at the byte cap even when the server sends more', async () => {
        handler = (_req, res) => {
            res.writeHead(200);
            const chunk = Buffer.alloc(64 * 1024);
            const write = () => {
                while (res.write(chunk)) {
                    /* fill until back-pressure */
                }
            };
            res.on('drain', write);
            write();
        };

        const measured = await measureDownloadSpeed(
            url,
            {},
            {
                maxBytes: 256 * 1024,
            }
        );

        expect(measured.bytes).toBeGreaterThanOrEqual(256 * 1024);
        expect(measured.bytes).toBeLessThan(256 * 1024 + 64 * 1024 * 4);
    });

    it('returns what it measured when the deadline cuts a slow server', async () => {
        handler = (_req, res) => {
            res.writeHead(200);
            res.write('partial');
        };

        const measured = await measureDownloadSpeed(url, {}, { maxMs: 150 });

        expect(measured.bytes).toBe(7);
    });

    it('returns what it measured when the connection drops after some bytes', async () => {
        handler = (_req, res) => {
            res.writeHead(200, { 'Content-Length': '1000' });
            res.write('partial');
            setTimeout(() => res.destroy(), 20);
        };

        const measured = await measureDownloadSpeed(url);

        expect(measured.bytes).toBe(7);
    });

    it('fails when nothing arrives: an error status or a silent server', async () => {
        handler = (_req, res) => {
            res.writeHead(404);
            res.end('missing');
        };
        await expect(measureDownloadSpeed(url)).rejects.toBeTruthy();

        handler = () => undefined;
        await expect(
            measureDownloadSpeed(url, {}, { maxMs: 100 })
        ).rejects.toBeTruthy();
    });

    it('samples the rate once per window, from the clock it is given', async () => {
        handler = (_req, res) => {
            res.writeHead(200);
            let sent = 0;
            const tick = setInterval(() => {
                res.write(Buffer.alloc(1000));
                if (++sent === 4) {
                    clearInterval(tick);
                    res.end();
                }
            }, 30);
        };
        // Each read of the clock moves it 250 ms: one sample per two reads
        // (500 ms), whatever chunks the network merges. The first and the
        // last reads are the start and the end of the test.
        let clock = -250;
        let reads = 0;
        const measured = await measureDownloadSpeed(
            url,
            {},
            {
                now: () => {
                    reads++;
                    return (clock += 250);
                },
            }
        );
        const chunks = reads - 2;

        expect(measured.bytes).toBe(4000);
        expect(chunks).toBeGreaterThanOrEqual(2);
        expect(measured.samples).toHaveLength(Math.floor(chunks / 2));
        for (const sample of measured.samples) {
            // Bytes of the window over its 500 ms, in bytes per second.
            expect(sample % 2).toBe(0);
            expect(sample).toBeGreaterThan(0);
        }
        expect(measured.seconds).toBe(((reads - 1) * 250) / 1000);
    });

    describe('the request', () => {
        const measure: SpeedTestMeasure = {
            bytes: 10,
            seconds: 1,
            samples: [10],
            server: 'synthetic-edge',
        };

        function databaseWith(
            rows: { url: string; playlistId: string; requestHeaders: null }[]
        ) {
            const chain = {
                from: () => chain,
                where: () => chain,
                orderBy: () => chain,
                limit: async () => rows,
            };
            return { select: () => chain } as unknown as DownloadsDatabase;
        }

        it('says there is nothing to test before any finished download', async () => {
            const measureSpy = jest.fn();

            await expect(
                speedTestRequest(
                    async () => databaseWith([]),
                    'playlist-1',
                    measureSpy
                )
            ).resolves.toEqual({ ok: false, reason: 'nothing-to-test' });
            expect(measureSpy).not.toHaveBeenCalled();
        });

        it('runs one test at a time: a second click shares the first', async () => {
            let finish!: (value: SpeedTestMeasure) => void;
            const measureSpy = jest.fn(
                () =>
                    new Promise<SpeedTestMeasure>((resolve) => {
                        finish = resolve;
                    })
            );
            const db = databaseWith([
                {
                    url: 'http://synthetic.invalid/movie.mkv',
                    playlistId: 'playlist-1',
                    requestHeaders: null,
                },
            ]);

            const first = speedTestRequest(
                async () => db,
                'playlist-1',
                measureSpy
            );
            const second = speedTestRequest(
                async () => db,
                'playlist-1',
                measureSpy
            );
            await new Promise((resolve) => setTimeout(resolve, 0));
            finish(measure);

            // With the address read: « Compte plein » knows it for ours.
            await expect(first).resolves.toEqual({
                ok: true,
                url: 'http://synthetic.invalid/movie.mkv',
                ...measure,
            });
            expect(second).toBe(first);
            expect(measureSpy).toHaveBeenCalledTimes(1);
        });

        // 4-19 « Santé des serveurs »: one account's rate is never given for
        // another's, and two accounts are never read at once.
        it('makes a test of another source wait for the one under way', async () => {
            const finish: ((value: SpeedTestMeasure) => void)[] = [];
            const measureSpy = jest.fn(
                () =>
                    new Promise<SpeedTestMeasure>((resolve) =>
                        finish.push(resolve)
                    )
            );
            const db = databaseWith([
                {
                    url: 'http://synthetic.invalid/movie.mkv',
                    playlistId: 'playlist-1',
                    requestHeaders: null,
                },
            ]);
            const settle = () =>
                new Promise((resolve) => setTimeout(resolve, 0));

            const first = speedTestRequest(
                async () => db,
                'playlist-1',
                measureSpy
            );
            const other = speedTestRequest(
                async () => db,
                'playlist-2',
                measureSpy
            );
            expect(other).not.toBe(first);
            await settle();
            expect(measureSpy).toHaveBeenCalledTimes(1);
            finish[0](measure);
            await first;
            await settle();
            expect(measureSpy).toHaveBeenCalledTimes(2);
            finish[1]({ ...measure, bytes: 99 });
            await expect(other).resolves.toMatchObject({ bytes: 99 });
        });

        it('frees the place at once when he leaves the page: what came is the measure', async () => {
            handler = (_req, res) => {
                res.writeHead(200);
                res.write('partial');
            };
            const db = databaseWith([
                { url, playlistId: 'playlist-1', requestHeaders: null },
            ]);
            let closed = false;
            server.on('request', (_req, res) =>
                res.on('close', () => (closed = true))
            );

            // Nothing under way: nothing to cut.
            cancelSpeedTest();
            const done = speedTestRequest(async () => db, 'playlist-1');
            await new Promise((resolve) => setTimeout(resolve, 150));
            cancelSpeedTest();

            await expect(done).resolves.toMatchObject({ ok: true, bytes: 7 });
            await new Promise((resolve) => setTimeout(resolve, 50));
            expect(closed).toBe(true);
        });

        it('reports a failed test without throwing to the page', async () => {
            const db = databaseWith([
                {
                    url: 'http://synthetic.invalid/movie.mkv',
                    playlistId: 'playlist-1',
                    requestHeaders: null,
                },
            ]);

            await expect(
                speedTestRequest(
                    async () => db,
                    undefined,
                    async () => {
                        throw new Error('ECONNRESET');
                    }
                )
            ).resolves.toEqual({ ok: false, reason: 'failed' });
        });
    });
});
