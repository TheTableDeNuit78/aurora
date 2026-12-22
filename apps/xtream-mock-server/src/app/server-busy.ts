import type { NextFunction, Request, Response } from 'express';
import { answerHeldLive } from './held-live.js';
import { answerRefusedLive, answerRefusedLiveAWhile } from './refused-live.js';
import { getScenario } from './scenarios.js';

/** Every media route of an account: live (HLS and TS), movies, episodes and
 * timeshift. */
export const SERVER_BUSY_ROUTES = [
    '/live/:username/:password/:streamId.m3u8',
    '/live/:username/:password/:streamId.ts',
    '/movie/:username/:password/:streamId.:ext',
    '/series/:username/:password/:streamId.:ext',
    '/timeshift/:username/:password/:duration/:start/:streamId.ts',
];

/**
 * Idea 11: with `downloadStreamFixture: 'server-busy'`, the provider accepts
 * the login and lists its catalog, then refuses every stream with 512 — what
 * Xtream panels answer when an account already uses all its connections.
 * S2-1: a `refused-live` account has each channel refused with a 407
 * (refused-live.ts), its films and episodes served as usual; S2-2: a
 * `refused-live-a-while` one, each channel for 30 s, then sent; a
 * `held-after-muted` one, sent as nothing, then refused while its place is
 * held (held-live.ts). Any other account goes on to its own route.
 */
export function answerServerBusy(
    request: Request,
    response: Response,
    next: NextFunction
): void {
    const scenario = getScenario(
        String(request.params['username'] ?? ''),
        String(request.params['password'] ?? '')
    );
    if (request.path.startsWith('/live/')) {
        if (scenario.downloadStreamFixture === 'refused-live') {
            answerRefusedLive(request, response);
            return;
        }
        if (scenario.downloadStreamFixture === 'refused-live-a-while') {
            answerRefusedLiveAWhile(request, response);
            return;
        }
        if (scenario.downloadStreamFixture === 'held-after-muted') {
            answerHeldLive(request, response);
            return;
        }
    }
    if (scenario.downloadStreamFixture !== 'server-busy') {
        next();
        return;
    }
    response.status(512).type('text/plain').send('Max connections reached');
}
