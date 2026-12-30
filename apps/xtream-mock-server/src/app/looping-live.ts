import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Request, Response } from 'express';

/** `live.mpegts` lasts six seconds (`src/fixtures/README.md`). */
export const LOOPING_LIVE_PERIOD_MS = 6_000;

let fixture: Buffer | null = null;
/** A live being read: by whom, on which socket, since when. */
export interface LiveReader {
    agent: string;
    port: number | undefined;
    openedMsAgo: number;
}
/** The lives still being sent, for `cutLoopingLives`. */
const sending = new Map<Response, { request: Request; openedAt: number }>();

/**
 * Drops every live still being sent, mid-stream, as a network cut does to
 * the player reading it (idea 37, 9b); returns how many.
 */
export function cutLoopingLives(): number {
    const count = sending.size;
    for (const response of sending.keys()) response.socket?.destroy();
    sending.clear();
    return count;
}

/**
 * `POST /cut-live`: the lives a player reads, broken off as by a cut. It names
 * each reader: two at once says nothing of whether the page, ffmpeg or the
 * main process opened the second.
 */
export function answerCutLive(_request: Request, response: Response): void {
    const now = Date.now();
    const readers = [...sending.values()].map(
        ({ request, openedAt }): LiveReader => ({
            agent: request.headers['user-agent'] ?? '',
            port: request.socket.remotePort,
            openedMsAgo: now - openedAt,
        })
    );
    response.json({ cut: cutLoopingLives(), readers });
}

/**
 * `looping-live` fixture: a live channel that never ends, as a provider's
 * `.ts` does — the six-second `live.mpegts` sent again every six seconds
 * until the client hangs up. A guide recording (ffmpeg, `-c copy`) gets real
 * MPEG-TS packets without any request leaving the machine.
 */
export function streamLoopingLive(
    request: Request,
    response: Response,
    timers: {
        set: (callback: () => void, ms: number) => unknown;
        clear: (handle: unknown) => void;
    } = {
        set: (callback, ms) => setTimeout(callback, ms),
        clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
    }
): void {
    const body = (fixture ??= readFileSync(
        join(process.cwd(), 'apps/xtream-mock-server/src/fixtures/live.mpegts')
    ));
    let stopped = false;
    let timer: unknown;
    const stop = () => {
        stopped = true;
        sending.delete(response);
        if (timer !== undefined) timers.clear(timer);
        timer = undefined;
    };
    const send = () => {
        timer = undefined;
        if (stopped || response.destroyed || response.writableEnded) return;
        response.write(body);
        timer = timers.set(send, LOOPING_LIVE_PERIOD_MS);
    };
    request.once('close', stop);
    response.once('close', stop);
    sending.set(response, { request, openedAt: Date.now() });
    response
        .status(200)
        .type('video/mp2t')
        .set('Cache-Control', 'no-store')
        .flushHeaders();
    send();
}
