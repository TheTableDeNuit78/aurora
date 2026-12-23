import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DiskWriteError } from './download-disk-write';
import { reserveAvailablePartialDownloadFile } from './download-file-path';
import { transferWithReconnects } from './download-reconnect';
import { acceptsByteRanges } from './download-resume-validation';
import {
    requestDownloadPause,
    type DownloadsDatabase,
    type DownloadTask,
} from './download-task';

// The production thresholds in samples, on 60 ms samples and small files.
// Windows runs node's timers in steps of about 15.6 ms: two probes 30 ms
// apart keep a sample close to its 60 ms.
jest.mock('./download-slow-relaunch', () => {
    const actual = jest.requireActual('./download-slow-relaunch');
    return {
        ...actual,
        SLOW_RELAUNCH: {
            ...actual.SLOW_RELAUNCH,
            sampleMs: 60,
            probesPerSample: 2,
            minBaselineBytes: 1024,
            minTotalBytes: 1024 * 1024,
            minRemainingBytes: 256 * 1024,
        },
    };
});

const mockSet = jest.fn(() => ({
    where: jest.fn().mockResolvedValue(undefined),
}));
const mockDb = { update: jest.fn(() => ({ set: mockSet })) };
jest.mock('../../database/connection', () => ({
    getDatabase: jest.fn(async () => mockDb),
}));

const TOTAL = 24 * 1024 * 1024;
const ENTITY = Buffer.alloc(TOTAL, 0);
for (let i = 0; i < TOTAL; i++) ENTITY[i] = (i * 31 + (i >> 12)) % 251;

describe('download relaunch of a slowed connection (R6, E3)', () => {
    let directory: string;
    let server: ReturnType<typeof createServer>;
    let url: string;
    let tasks: DownloadTask[];
    let requests: { range: string | undefined }[];
    let timers: ReturnType<typeof setTimeout>[];
    let rangeSupport: boolean;
    let stopsDead: boolean;
    let accountAsks: number;

    beforeEach(async () => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        tasks = [];
        requests = [];
        timers = [];
        rangeSupport = true;
        stopsDead = false;
        accountAsks = 0;
        directory = await mkdtemp(join(tmpdir(), 'download-slow-'));
        server = createServer((req, res) => serve(req, res));
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/movie/u/p/7.mp4`;
    });

    afterEach(async () => {
        for (const task of tasks) {
            task.cancelRequested = true;
            task.abortController?.abort();
        }
        for (const timer of timers) clearTimeout(timer);
        const closed = new Promise<void>((resolve) =>
            server.close(() => resolve())
        );
        server.closeAllConnections();
        await closed;
        await rm(directory, { recursive: true, force: true });
        jest.restoreAllMocks();
    });

    /**
     * The first connection sends its first 3 MiB in 64 KiB steps 8 ms apart
     * (16 ms on Windows: 4 MB/s) — a pace the network sets, not the disk,
     * even on a loaded machine — then trickles
     * 1 KiB every 50 ms, the throttle E3 answers. After 3 s of trickle it
     * sends the rest at once: without a relaunch the test fails on its
     * request count instead of its timeout. Every later connection runs fast.
     * The account always counts one place taken, of one.
     */
    function serve(req: IncomingMessage, res: ServerResponse) {
        if (req.url?.startsWith('/player_api.php')) {
            accountAsks += 1;
            res.setHeader('Content-Type', 'application/json');
            res.end('{"user_info":{"active_cons":"1","max_connections":"1"}}');
            return;
        }
        const range = req.headers.range;
        requests.push({ range });
        const match = rangeSupport ? range?.match(/^bytes=(\d+)-$/) : null;
        const start = match ? Number(match[1]) : 0;
        const headers: Record<string, string> = {
            'Content-Length': String(TOTAL - start),
            ETag: '"movie-24"',
        };
        if (rangeSupport) headers['Accept-Ranges'] = 'bytes';
        if (match) {
            headers['Content-Range'] = `bytes ${start}-${TOTAL - 1}/${TOTAL}`;
        }
        res.writeHead(match ? 206 : 200, headers);
        if (requests.length > 1) {
            res.end(ENTITY.subarray(start));
            return;
        }
        let offset = start;
        let slowSince: number | null = null;
        const pump = () => {
            if (res.destroyed || offset >= TOTAL) return;
            const fast = offset - start < 3 * 1024 * 1024;
            if (!fast && stopsDead) return;
            if (!fast) slowSince ??= Date.now();
            if (slowSince !== null && Date.now() - slowSince > 3000) {
                res.end(ENTITY.subarray(offset));
                return;
            }
            const size = Math.min(fast ? 64 * 1024 : 1024, TOTAL - offset);
            res.write(ENTITY.subarray(offset, offset + size));
            offset += size;
            timers.push(setTimeout(pump, fast ? 8 : 50));
        };
        pump();
    }

    function createTask(): DownloadTask {
        const task: DownloadTask = {
            id: 1,
            directory,
            fileName: 'movie.mp4',
            url,
        };
        tasks.push(task);
        return task;
    }

    it('relaunches the slowed connection with Range and keeps the file byte for byte', async () => {
        const task = createTask();
        const reservation = reserveAvailablePartialDownloadFile(
            directory,
            task.fileName
        );

        const progress = await transferWithReconnects(
            mockDb as unknown as DownloadsDatabase,
            task,
            reservation,
            { delayMs: 0 }
        );

        expect(progress).toEqual({ bytesDownloaded: TOTAL, totalBytes: TOTAL });
        expect(requests).toHaveLength(2);
        expect(requests[0].range).toBeUndefined();
        const resumedAt = Number(
            requests[1].range?.match(/^bytes=(\d+)-$/)?.[1]
        );
        expect(resumedAt).toBeGreaterThan(0);
        expect(task.slowRelaunch).toMatchObject({ relaunches: 1 });
        // The place counted is its own: it did not wait for it.
        expect(accountAsks).toBe(1);
        expect(task.hasPlace).toBe(true);
        const saved = await readFile(reservation.partialPath);
        expect(saved.equals(ENTITY)).toBe(true);
    }, 15_000);

    it('waits for its place once the connection stopped dead: somebody may have taken it', async () => {
        stopsDead = true;
        const task = createTask();
        const transfer = transferWithReconnects(
            mockDb as unknown as DownloadsDatabase,
            task,
            reserveAvailablePartialDownloadFile(directory, task.fileName),
            { delayMs: 0 }
        );
        transfer.catch(() => undefined);

        for (let turn = 0; turn < 200 && !task.waitsForPlace; turn++) {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(task.waitsForPlace).toBe(true);
        expect(task.slowRelaunch).toMatchObject({ relaunches: 1 });
        expect(requests).toHaveLength(1);

        requestDownloadPause(task);
        await expect(transfer).rejects.toThrow('ETIMEDOUT');
    }, 15_000);

    it('never relaunches a response that cannot resume, whose pause keeps the validator', async () => {
        rangeSupport = false;
        const task = createTask();
        const reservation = reserveAvailablePartialDownloadFile(
            directory,
            task.fileName
        );
        const transfer = transferWithReconnects(
            mockDb as unknown as DownloadsDatabase,
            task,
            reservation,
            { delayMs: 0 }
        );
        transfer.catch(() => undefined);

        // About 40 samples: twice the age at which the slowed one is
        // relaunched, and still within the 3 s of trickle.
        await new Promise((resolve) => setTimeout(resolve, 2500));

        expect(requests).toHaveLength(1);
        expect(task.slowRelaunch).toBeUndefined();

        // Only a real response shows it: axios and node take it down without
        // an error of its own. Taken for a refusal of the disk, a pause
        // dropped the validator Resume continues the file with (If-Range).
        requestDownloadPause(task);
        const stopped = await transfer.catch((error: unknown) => error);
        expect(stopped).toBeInstanceOf(Error);
        expect(stopped).not.toBeInstanceOf(DiskWriteError);
        expect(task.resumeValidator).toBe('"movie-24"');
    });

    it('tells which responses can resume: a 206, or Accept-Ranges: bytes', () => {
        expect(acceptsByteRanges(206, {})).toBe(true);
        expect(acceptsByteRanges(200, { 'accept-ranges': 'bytes' })).toBe(true);
        // Node gives the header names in lower case; the value may vary.
        expect(acceptsByteRanges(200, { 'accept-ranges': 'Bytes' })).toBe(true);
        expect(acceptsByteRanges(200, { 'accept-ranges': 'none' })).toBe(false);
        expect(acceptsByteRanges(200, {})).toBe(false);
    });
});
