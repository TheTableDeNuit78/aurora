import type { Request, Response } from 'express';
import { streamLoopingLive } from './looping-live.js';

/**
 * S2-1 (Hugo, 28 Nov 2026 at 20:30: « pour Ciné Plus classique, ils me disent
 * impossible de charger le flux »): what his provider answers on some
 * channels while its others play and nobody holds the account — 407 at once,
 * not a byte, as HTML (measured on 28 Nov 2026 at 22:46). Direct keeps such a
 * channel muted once the account shows nobody else on it.
 */
export function answerRefusedLive(_request: Request, response: Response): void {
    response.status(407).type('text/html').end();
}

/** How long a `revient` channel stays refused from its first refusal. */
export const REFUSED_LIVE_FOR_MS = 30_000;
/** Past this, a channel's refusal is forgotten: a new run starts over. */
export const REFUSAL_FORGOTTEN_MS = 180_000;
/** The clock of the refusals; a test sets its own. */
export const refusedLiveClock = { now: (): number => Date.now() };
/** `user/password/channel` → when it was first refused. */
const refusedSince = new Map<string, number>();

/**
 * `/reset` forgets the refusals too, of one account or all: two tests in a
 * row on `revient` (C484 C's, 10 Dec 2026) — the second found the channel the
 * first had refused already sent, its 3 minutes not over.
 */
export function resetRefusedLive(username?: string, password?: string): void {
    if (username === undefined || password === undefined) {
        refusedSince.clear();
        return;
    }
    const prefix = `${username}/${password}/`;
    for (const key of [...refusedSince.keys()])
        if (key.startsWith(prefix)) refusedSince.delete(key);
}

/**
 * S2-2 (Hugo, 28 Nov 2026 at 21:35: « Peut-être qu'ils vont revenir d'un
 * coup »): a channel refused with a 407 for a while, then sent as a live that
 * never ends — what Direct's recheck takes the ⚠ off for. Its `.ts` and
 * `.m3u8` are one channel. A refusal older than {@link REFUSAL_FORGOTTEN_MS}
 * starts a new while, as one `/reset` forgot ({@link resetRefusedLive}).
 */
export function answerRefusedLiveAWhile(
    request: Request,
    response: Response
): void {
    const { username, password, streamId } = request.params;
    const key = `${username}/${password}/${streamId}`;
    const now = refusedLiveClock.now();
    const since = refusedSince.get(key);
    if (since === undefined || now - since >= REFUSAL_FORGOTTEN_MS) {
        refusedSince.set(key, now);
        answerRefusedLive(request, response);
        return;
    }
    if (now - since < REFUSED_LIVE_FOR_MS) {
        answerRefusedLive(request, response);
        return;
    }
    streamLoopingLive(request, response);
}
