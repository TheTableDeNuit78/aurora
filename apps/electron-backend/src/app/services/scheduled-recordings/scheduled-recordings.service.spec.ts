import type { ScheduleRecordingRequest } from '@iptvnator/shared/interfaces';
import {
    MAX_RESTARTS,
    MAX_TIMER_SLICE_MS,
    RECORDING_LEAD_MS,
    RECORDING_TAIL_MS,
} from './scheduled-recording-plan';
import type {
    CaptureProcess,
    FinishedRecordingStatus,
    RecordingRowValues,
} from './scheduled-recording-entry';
import { ScheduledRecordingsService } from './scheduled-recordings.service';

const MIN = 60_000;
const T0 = Date.parse('2026-11-20T18:00:00.000Z');

class FakeProcess implements CaptureProcess {
    stopAsked = false;
    killed = false;
    private listener: ((code: number | null, tail: string) => void) | null =
        null;
    constructor(
        readonly binary: string,
        readonly args: string[]
    ) {}
    requestStop(): void {
        this.stopAsked = true;
    }
    kill(): void {
        this.killed = true;
    }
    onExit(listener: (code: number | null, tail: string) => void): void {
        this.listener = listener;
    }
    exit(code: number | null = 0, tail = ''): void {
        const listener = this.listener;
        this.listener = null;
        listener?.(code, tail);
    }
}

interface Timer {
    at: number;
    callback: () => void;
    cleared: boolean;
    ms: number;
}

function harness(
    options: { saved?: string | null; binary?: string | null } = {}
) {
    let now = T0;
    let nextId = 1;
    let nextRow = 100;
    const timers: Timer[] = [];
    const processes: FakeProcess[] = [];
    const sizes = new Map<string, number | null>();
    const rows = new Map<
        number,
        RecordingRowValues & {
            status: string;
            size?: number | null;
            error?: string;
        }
    >();
    const removed: string[] = [];
    const reserved: string[] = [];
    const saves: string[] = [];
    let broadcasts = 0;
    /** The next row insert waits for this (a slow database). */
    let insertGate: Promise<void> = Promise.resolve();

    const service = new ScheduledRecordingsService({
        now: () => now,
        newId: () => `s${nextId++}`,
        load: async () => options.saved ?? null,
        save: async (json) => {
            saves.push(json);
        },
        binary: () =>
            options.binary === undefined ? 'C:/ffmpeg.exe' : options.binary,
        spawn: (binary, args) => {
            const process = new FakeProcess(binary, args);
            processes.push(process);
            return process;
        },
        reserveFile: (directory, fileName) => {
            const filePath = `${directory}/${reserved.length}-${fileName}`;
            reserved.push(filePath);
            sizes.set(filePath, 0);
            return filePath;
        },
        defaultDirectory: () => 'C:/Downloads',
        fileSize: async (filePath) => sizes.get(filePath) ?? 0,
        removeFile: (filePath) => {
            removed.push(filePath);
        },
        insertRow: async (values) => {
            await insertGate;
            const id = nextRow++;
            rows.set(id, { ...values, status: 'recording' });
            return id;
        },
        finishRow: async (
            rowId,
            status: FinishedRecordingStatus,
            size,
            error
        ) => {
            // Like the real update, guarded on status 'recording'.
            const row = rows.get(rowId);
            if (row?.status === 'recording') {
                Object.assign(row, { status, size, error });
            }
        },
        broadcast: () => {
            broadcasts += 1;
        },
        setTimer: (callback, ms) => {
            const timer = { at: now + ms, callback, cleared: false, ms };
            timers.push(timer);
            return timer;
        },
        clearTimer: (handle) => {
            (handle as Timer).cleared = true;
        },
    });

    const flush = async () => {
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
    };

    return {
        service,
        timers,
        processes,
        sizes,
        rows,
        removed,
        reserved,
        saves,
        broadcasts: () => broadcasts,
        flush,
        /** Moves the clock, firing every due timer in order. */
        advance: async (ms: number) => {
            const target = now + ms;
            for (;;) {
                const due = timers
                    .filter((timer) => !timer.cleared && timer.at <= target)
                    .sort((a, b) => a.at - b.at)[0];
                if (!due) break;
                now = Math.max(now, due.at);
                due.cleared = true;
                due.callback();
                await flush();
            }
            now = target;
            await flush();
        },
        /** Moves the clock without firing anything: the PC sleeps. */
        sleep: (ms: number) => {
            now += ms;
        },
        pendingTimers: () => timers.filter((timer) => !timer.cleared),
        /** Holds every insert until the returned function is called. */
        holdInserts: () => {
            let release = () => undefined as void;
            insertGate = new Promise<void>((resolve) => {
                release = resolve;
            });
            return () => {
                release();
                insertGate = Promise.resolve();
            };
        },
    };
}

function request(
    startMin: number,
    stopMin: number,
    extra: Partial<ScheduleRecordingRequest> = {}
): ScheduleRecordingRequest {
    return {
        url: 'http://panel.example/live/u/p/7.ts',
        userAgent: 'VLC/3.0',
        channelName: 'Ciné Rivage',
        playlistId: 'pl-1',
        sourceType: 'xtream',
        epgChannelId: 'cine.fr',
        program: {
            title: 'Trois Lunes',
            description: 'Un film',
            start: new Date(T0 + startMin * MIN).toISOString(),
            stop: new Date(T0 + stopMin * MIN).toISOString(),
        },
        ...extra,
    };
}

describe('ScheduledRecordingsService', () => {
    it('schedules a programme to come, saves it, and tells the renderer', async () => {
        const h = harness();
        const result = await h.service.schedule(request(60, 120));
        expect(result).toEqual({
            ok: true,
            scheduled: expect.objectContaining({
                id: 's1',
                state: 'scheduled',
                programTitle: 'Trois Lunes',
                captureStart: new Date(
                    T0 + 60 * MIN - RECORDING_LEAD_MS
                ).toISOString(),
                captureStop: new Date(
                    T0 + 120 * MIN + RECORDING_TAIL_MS
                ).toISOString(),
            }),
        });
        await h.flush();
        expect(JSON.parse(h.saves.at(-1) ?? '[]')).toHaveLength(1);
        expect(h.broadcasts()).toBe(1);
        expect(h.processes).toHaveLength(0);
        expect(await h.service.list()).toEqual([
            expect.objectContaining({ id: 's1', state: 'scheduled' }),
        ]);
    });

    it('refuses an ended programme, and a build without ffmpeg', async () => {
        expect(await harness().service.schedule(request(-90, -10))).toEqual({
            ok: false,
            reason: 'ended',
        });
        expect(
            await harness({ binary: null }).service.schedule(request(60, 120))
        ).toEqual({ ok: false, reason: 'unavailable' });
    });

    it('schedules the same programme only once', async () => {
        const h = harness();
        await h.service.schedule(request(60, 120));
        const again = await h.service.schedule(request(60, 120));
        expect(again).toEqual({
            ok: true,
            scheduled: expect.objectContaining({ id: 's1' }),
        });
        expect(await h.service.list()).toHaveLength(1);
    });

    it('records at the time it airs, then stops after the tail and keeps the file', async () => {
        const h = harness();
        await h.service.schedule(request(60, 120));
        await h.advance(59 * MIN - 1);
        expect(h.processes).toHaveLength(0);
        await h.advance(1);

        expect(h.processes).toHaveLength(1);
        const [ffmpeg] = h.processes;
        expect(ffmpeg.binary).toBe('C:/ffmpeg.exe');
        expect(ffmpeg.args).toContain('http://panel.example/live/u/p/7.ts');
        expect(ffmpeg.args.at(-1)).toBe(h.reserved[0]);
        expect(h.reserved[0]).toMatch(
            /^C:\/Downloads\/0-Trois Lunes \(Ciné Rivage\)-\d{8}-\d{6}\.ts$/
        );
        const [rowId] = [...h.rows.keys()];
        expect(h.rows.get(rowId)).toEqual(
            expect.objectContaining({
                sessionId: 'scheduled:s1',
                status: 'recording',
                channelName: 'Ciné Rivage',
                programTitle: 'Trois Lunes',
                epgChannelId: 'cine.fr',
            })
        );
        expect(await h.service.list()).toEqual([
            expect.objectContaining({ state: 'recording', recordingId: rowId }),
        ]);
        expect(h.service.activeRowIds()).toEqual(new Set([rowId]));

        h.sizes.set(h.reserved[0], 5_000_000);
        await h.advance(63 * MIN - 1);
        expect(ffmpeg.stopAsked).toBe(false);
        await h.advance(1);
        expect(ffmpeg.stopAsked).toBe(true);
        ffmpeg.exit(0);
        await h.flush();

        expect(h.rows.get(rowId)).toEqual(
            expect.objectContaining({ status: 'completed', size: 5_000_000 })
        );
        expect(await h.service.list()).toEqual([]);
        expect(h.service.activeRowIds()).toEqual(new Set());
        expect(h.removed).toEqual([]);
    });

    it('starts at once a programme already under way (old D391)', async () => {
        const h = harness();
        await h.service.schedule(request(-30, 30, { directory: 'D:/Rec' }));
        await h.flush();
        expect(h.processes).toHaveLength(1);
        expect(h.reserved[0].startsWith('D:/Rec/')).toBe(true);
    });

    it('a drop after some bytes: that part is kept, a new file carries on', async () => {
        const h = harness();
        await h.service.schedule(request(-5, 60));
        await h.flush();
        const firstRow = [...h.rows.keys()][0];
        h.sizes.set(h.reserved[0], 1_000);
        h.processes[0].exit(1, 'Connection reset');
        await h.flush();

        expect(h.rows.get(firstRow)).toEqual(
            expect.objectContaining({ status: 'interrupted', size: 1_000 })
        );
        expect(h.rows.size).toBe(2);
        expect(h.processes).toHaveLength(1);
        await h.advance(2_000);
        expect(h.processes).toHaveLength(2);
        expect(h.processes[1].args.at(-1)).toBe(h.reserved[1]);
        const secondRow = [...h.rows.keys()][1];
        expect(await h.service.list()).toEqual([
            expect.objectContaining({ recordingId: secondRow }),
        ]);
    });

    it('stopped right after a drop: closed once, no new file, no retry', async () => {
        const h = harness();
        await h.service.schedule(request(-5, 60));
        await h.flush();
        const rowId = [...h.rows.keys()][0];
        h.sizes.set(h.reserved[0], 700);
        h.processes[0].exit(1);
        expect(h.service.stopRow(rowId)).toBe(true);
        await h.advance(20_000);

        expect(h.rows.get(rowId)).toEqual(
            expect.objectContaining({ status: 'completed', size: 700 })
        );
        expect(h.reserved).toHaveLength(1);
        expect(h.processes).toHaveLength(1);
        expect(await h.service.list()).toEqual([]);
    });

    it('stopped while the next file’s row is written: that row ends failed, nothing stays recording', async () => {
        const h = harness();
        await h.service.schedule(request(-5, 60));
        await h.flush();
        const firstRow = [...h.rows.keys()][0];
        h.sizes.set(h.reserved[0], 700);
        const release = h.holdInserts();
        h.processes[0].exit(1);
        await h.flush();
        // The partial is closed; the new row waits on the database.
        expect(h.rows.get(firstRow)?.status).toBe('interrupted');
        expect(h.service.stopRow(firstRow)).toBe(true);
        release();
        await h.advance(20_000);

        expect([...h.rows.values()].map((row) => row.status)).toEqual([
            'interrupted',
            'failed',
        ]);
        expect(h.removed).toEqual([h.reserved[1]]);
        expect(h.processes).toHaveLength(1);
        expect(await h.service.list()).toEqual([]);
        expect(h.service.activeRowIds()).toEqual(new Set());
    });

    it('a drop before any byte: the same file and row are tried again', async () => {
        const h = harness();
        await h.service.schedule(request(-5, 60));
        await h.flush();
        h.processes[0].exit(1);
        await h.flush();
        await h.advance(2_000);
        h.processes[1].exit(1);
        await h.flush();
        await h.advance(4_000);

        expect(h.processes).toHaveLength(3);
        expect(h.reserved).toHaveLength(1);
        expect(h.rows.size).toBe(1);
        expect([...h.rows.values()][0].status).toBe('recording');
    });

    it(`gives up after ${MAX_RESTARTS} tries: an empty capture is failed and its file removed`, async () => {
        const h = harness();
        await h.service.schedule(request(-5, 600));
        await h.flush();
        for (let i = 0; i <= MAX_RESTARTS; i += 1) {
            h.processes.at(-1)?.exit(1, 'Server returned 404 Not Found');
            await h.flush();
            await h.advance(15_000);
        }
        expect(h.processes).toHaveLength(MAX_RESTARTS + 1);
        expect([...h.rows.values()][0]).toEqual(
            expect.objectContaining({
                status: 'failed',
                size: null,
                error: 'Server returned 404 Not Found',
            })
        );
        expect(h.removed).toEqual([h.reserved[0]]);
        expect(await h.service.list()).toEqual([]);
    });

    it('a programme that aired while Aurora was closed is missed, never caught up (old D134)', async () => {
        const first = harness();
        await first.service.schedule(request(60, 120));
        await first.flush();
        const saved = first.saves.at(-1) ?? null;

        const relaunched = harness({ saved });
        relaunched.sleep(3 * 60 * MIN);
        await relaunched.service.start();
        expect(relaunched.processes).toHaveLength(0);
        expect(await relaunched.service.list()).toEqual([
            expect.objectContaining({
                state: 'missed',
                missedReason: 'closed',
            }),
        ]);
    });

    it('a programme that aired while the PC slept is missed as asleep', async () => {
        const h = harness();
        await h.service.schedule(request(60, 120));
        h.sleep(3 * 60 * MIN);
        await h.advance(0);
        expect(await h.service.list()).toEqual([
            expect.objectContaining({
                state: 'missed',
                missedReason: 'asleep',
            }),
        ]);
        expect(h.processes).toHaveLength(0);
    });

    it('woken during the programme, it starts late and still stops at the planned time', async () => {
        const h = harness();
        await h.service.schedule(request(60, 120));
        h.sleep(90 * MIN);
        await h.service.recheck('asleep');
        await h.flush();
        expect(h.processes).toHaveLength(1);
        await h.advance(32 * MIN - 1);
        expect(h.processes[0].stopAsked).toBe(false);
        await h.advance(1);
        expect(h.processes[0].stopAsked).toBe(true);
    });

    it('after a quit mid-capture: what still airs goes to a new file, an ended one is dropped', async () => {
        const first = harness();
        await first.service.schedule(request(-5, 60));
        await first.service.schedule(
            request(-5, 10, { url: 'http://panel.example/live/u/p/8.ts' })
        );
        await first.flush();
        first.service.shutdown();
        expect(first.processes.every((process) => process.killed)).toBe(true);
        const saved = first.saves.at(-1) ?? null;
        expect(
            (JSON.parse(saved ?? '[]') as { state: string }[]).map(
                (entry) => entry.state
            )
        ).toEqual(['recording', 'recording']);

        const relaunched = harness({ saved });
        relaunched.sleep(30 * MIN);
        await relaunched.service.start();
        await relaunched.flush();
        expect(relaunched.processes).toHaveLength(1);
        expect(relaunched.processes[0].args).toContain(
            'http://panel.example/live/u/p/7.ts'
        );
        expect(await relaunched.service.list()).toEqual([
            expect.objectContaining({ state: 'recording' }),
        ]);
    });

    it('cancel forgets a waiting entry; on a capture it stops and keeps what was recorded', async () => {
        const h = harness();
        const waiting = await h.service.schedule(request(60, 120));
        const live = await h.service.schedule(
            request(-5, 60, { url: 'http://panel.example/live/u/p/8.ts' })
        );
        await h.flush();
        if (!waiting.ok || !live.ok) throw new Error('not scheduled');

        expect(await h.service.cancel(waiting.scheduled.id)).toBe(true);
        // Its start timer (59 min) is gone; the capture's stop (62 min) stays.
        expect(h.pendingTimers().map((timer) => timer.ms)).toEqual([62 * MIN]);

        h.sizes.set(h.reserved[0], 42);
        expect(await h.service.cancel(live.scheduled.id)).toBe(true);
        expect(h.processes[0].stopAsked).toBe(true);
        h.processes[0].exit(0);
        await h.flush();
        expect([...h.rows.values()][0]).toEqual(
            expect.objectContaining({ status: 'completed', size: 42 })
        );
        expect(await h.service.list()).toEqual([]);
        expect(await h.service.cancel('nope')).toBe(false);
    });

    it('stops a capture from its recordings row, and kills ffmpeg if it never answers', async () => {
        const h = harness();
        await h.service.schedule(request(-5, 60));
        await h.flush();
        const rowId = [...h.rows.keys()][0];
        expect(h.service.stopRow(999)).toBe(false);
        expect(h.service.stopRow(rowId)).toBe(true);
        expect(h.processes[0].stopAsked).toBe(true);
        await h.advance(10_000);
        expect(h.processes[0].killed).toBe(true);
    });

    it('cuts a wait of 40 days into day-long timers (old D961)', async () => {
        const h = harness();
        await h.service.schedule(request(40 * 24 * 60, 40 * 24 * 60 + 60));
        expect(h.pendingTimers().map((timer) => timer.ms)).toEqual([
            MAX_TIMER_SLICE_MS,
        ]);
        await h.advance(MAX_TIMER_SLICE_MS);
        expect(h.pendingTimers().map((timer) => timer.ms)).toEqual([
            MAX_TIMER_SLICE_MS,
        ]);
        expect(h.processes).toHaveLength(0);
    });

    it('reads a damaged list as empty, and drops misses older than 30 days', async () => {
        expect(await harness({ saved: '{oops' }).service.list()).toEqual([]);
        const old = {
            id: 'old',
            state: 'missed',
            missedReason: 'closed',
            request: request(-60 * 24 * 60, -60 * 24 * 60 + 60),
            startAtMs: 0,
            stopAtMs: 1,
            programStopMs: T0 - 31 * 24 * 60 * MIN,
        };
        const recent = { ...old, id: 'recent', programStopMs: T0 - MIN };
        const h = harness({ saved: JSON.stringify([old, recent, { id: 3 }]) });
        expect((await h.service.list()).map((entry) => entry.id)).toEqual([
            'recent',
        ]);
    });
});
