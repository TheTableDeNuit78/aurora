import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Request, Response } from 'express';
import {
    cutLoopingLives,
    LOOPING_LIVE_PERIOD_MS,
    streamLoopingLive,
} from './looping-live.js';
import { createXtreamMockApp } from './server.js';
import { startLoopbackServer } from './testing/http-server.fixture.js';

jest.mock('@faker-js/faker', () => ({
    faker: { seed: jest.fn() },
}));

beforeEach(() => cutLoopingLives());

const clip = readFileSync(
    join(process.cwd(), 'apps/xtream-mock-server/src/fixtures/live.mpegts')
);

function open() {
    const closers: Array<() => void> = [];
    const pending: Array<{ callback: () => void; ms: number }> = [];
    const cleared: unknown[] = [];
    const request = {
        once: (_event: string, listener: () => void) => closers.push(listener),
    } as unknown as Request;
    const response = {
        destroyed: false,
        writableEnded: false,
        status: jest.fn().mockReturnThis(),
        type: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        flushHeaders: jest.fn(),
        write: jest.fn(),
        once: (_event: string, listener: () => void) => closers.push(listener),
        socket: { destroy: jest.fn() },
    };
    streamLoopingLive(request, response as unknown as Response, {
        set: (callback, ms) => {
            const handle = { callback, ms };
            pending.push(handle);
            return handle;
        },
        clear: (handle) => cleared.push(handle),
    });
    const tick = () => pending.shift()?.callback();
    return { response, pending, cleared, tick, hangUp: () => closers[0]() };
}

test('sends the MPEG-TS clip at once, then again every six seconds', () => {
    const live = open();
    expect(live.response.status).toHaveBeenCalledWith(200);
    expect(live.response.type).toHaveBeenCalledWith('video/mp2t');
    expect(live.response.flushHeaders).toHaveBeenCalled();
    expect(live.response.write).toHaveBeenCalledTimes(1);
    expect(live.response.write.mock.calls[0][0].equals(clip)).toBe(true);
    // A transport stream: 188-byte packets, each opened by 0x47.
    expect(clip[0]).toBe(0x47);
    expect(clip.length % 188).toBe(0);
    expect(live.pending.map((timer) => timer.ms)).toEqual([
        LOOPING_LIVE_PERIOD_MS,
    ]);
    live.tick();
    live.tick();
    expect(live.response.write).toHaveBeenCalledTimes(3);
});

test('stops when the client hangs up, and never writes to a closed response', () => {
    const live = open();
    const waiting = live.pending[0];
    live.hangUp();
    expect(live.cleared).toEqual([waiting]);
    waiting.callback();
    expect(live.response.write).toHaveBeenCalledTimes(1);

    const ended = open();
    ended.response.writableEnded = true;
    ended.tick();
    expect(ended.response.write).toHaveBeenCalledTimes(1);
    expect(ended.pending).toEqual([]);
});

// Idea 37: a cut in the middle of a live — the network that goes, as the
// player meets it — and the network that comes back.
test('drops every live still being sent, and none a client hung up', () => {
    const first = open();
    const second = open();
    const gone = open();
    gone.hangUp();

    expect(cutLoopingLives()).toBe(2);
    expect(first.response.socket.destroy).toHaveBeenCalledTimes(1);
    expect(second.response.socket.destroy).toHaveBeenCalledTimes(1);
    expect(gone.response.socket.destroy).not.toHaveBeenCalled();
    expect(cutLoopingLives()).toBe(0);
});

test('POST /cut-live breaks the live a player is reading', async () => {
    const running = await startLoopbackServer(
        createXtreamMockApp({ host: '127.0.0.1', port: 0 })
    );
    try {
        const live = await fetch(
            `${running.origin}/live/debut/debut/10000.ts`,
            { headers: { 'user-agent': 'the player' } }
        );
        expect(live.status).toBe(200);
        const reader = live.body?.getReader();
        expect((await reader?.read())?.done).toBe(false);

        const cut = await fetch(`${running.origin}/cut-live`, {
            method: 'POST',
        });
        // Who was reading, so that a second reader names itself.
        expect(await cut.json()).toEqual({
            cut: 1,
            readers: [
                {
                    agent: 'the player',
                    port: expect.any(Number),
                    openedMsAgo: expect.any(Number),
                },
            ],
        });
        // The body breaks off: no clean end, as a cut leaves it.
        await expect(
            (async () => {
                for (;;) if ((await reader?.read())?.done) return 'ended';
            })()
        ).rejects.toThrow();
    } finally {
        await running.close();
    }
});
