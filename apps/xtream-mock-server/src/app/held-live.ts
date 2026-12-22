import type { Request, Response } from 'express';
import { answerMuted } from './muted-titles.js';
import { answerRefusedLive } from './refused-live.js';

/**
 * 3R-C361A-E2E-PLACE-GARDEE: what Hugo's provider did on a dead channel, his
 * account having one place (the exe of 5 Dec 2026, `VERDICT-CASE-B-0704.md`):
 * the channel answers 200 without a byte, then the provider keeps the place
 * the failed player took for a while — the account says 1 of 1, and every
 * channel is refused with a 407 —, then lets it go. Measured ~70 s there;
 * {@link HELD_LIVE_FOR_MS} here, so an e2e sees it end.
 */
export const HELD_LIVE_FOR_MS = 20_000;
/** The clock of the held places; a test sets its own. */
export const heldLiveClock = { now: (): number => Date.now() };
/** `user/password` → until when its only place stays held. */
const heldUntil = new Map<string, number>();

const accountKey = (username: string, password: string) =>
    `${username}/${password}`;

/** True while the account's place is held by the last channel it sent. */
export function isLivePlaceHeld(username: string, password: string): boolean {
    const until = heldUntil.get(accountKey(username, password));
    return until !== undefined && heldLiveClock.now() < until;
}

/** A channel of a `held-after-muted` account: refused while its place is
 * held, else sent as nothing — and the place held from then on. */
export function answerHeldLive(request: Request, response: Response): void {
    const username = String(request.params['username'] ?? '');
    const password = String(request.params['password'] ?? '');
    if (isLivePlaceHeld(username, password)) {
        answerRefusedLive(request, response);
        return;
    }
    heldUntil.set(
        accountKey(username, password),
        heldLiveClock.now() + HELD_LIVE_FOR_MS
    );
    answerMuted(request, response);
}
