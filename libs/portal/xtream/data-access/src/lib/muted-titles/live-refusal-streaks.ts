import { Injectable } from '@angular/core';
import { LIVE_RECHECK_EVERY_MS } from './live-check-rules';
import { LIVE_SWEEP_FRESH_MS } from './live-muted-sweep';

/**
 * C255 b (Hugo, 1 Dec 2026 at 03:04: « 255B »): a 407 while nobody else holds
 * the account makes a channel's ⚠ only on its second refusal in a row, asked
 * again a minute later (the recheck's round). Measured on his account the
 * night before (C242 a): 245 of 251 such refusals were the channel's own, but
 * 6 came on channels that answered a few minutes later. The first refusal
 * now leaves the channel « not yet checked »; a clear answer between the two
 * starts the count again; a channel already muted stays muted on a refusal.
 * The second ask comes with the minute recheck's next round at least this
 * long after the first refusal: 30 to 90 s later — never one right after it.
 */
export const LIVE_REFUSAL_MIN_GAP_MS = LIVE_RECHECK_EVERY_MS / 2;

export interface LiveRefusalTiming {
    readonly now?: () => number;
    /** The second refusal counts this long after the first, at least. */
    readonly minGapMs?: number;
    /** A first refusal older than this counts no more. */
    readonly withinMs?: number;
}

/**
 * The first own refusals waiting for their second, per account and channel,
 * for the app's checker (its background asks and its minute recheck). A
 * channel Hugo plays that fails keeps its ⚠ at once, as before (C201 a, Hugo,
 * 29 Nov 2026 at 18:05: « qu'il apparaisse direct »): the error is on screen.
 */
@Injectable({ providedIn: 'root' })
export class LiveRefusalStreaks {
    /** `playlistId` → channel → when its first own refusal came. */
    private readonly first = new Map<string, Map<number, number>>();

    /**
     * A 407's verdict, `check` saying whether the refusal is the channel's
     * own (nobody else on the account): `true` for a channel already muted,
     * or for an own refusal at least `minGapMs` after a first one kept less
     * than `withinMs` ago; otherwise `false` (no verdict) — the first is kept,
     * one too soon after it changes nothing.
     */
    async confirm(
        playlistId: string,
        channelId: number,
        alreadyMuted: boolean,
        check: () => Promise<boolean>,
        timing: LiveRefusalTiming = {}
    ): Promise<boolean> {
        const own = await check().catch(() => false);
        if (!own) return false;
        if (alreadyMuted) {
            this.clear(playlistId, channelId);
            return true;
        }
        const { now = Date.now, minGapMs = LIVE_REFUSAL_MIN_GAP_MS } = timing;
        const withinMs = timing.withinMs ?? LIVE_SWEEP_FRESH_MS;
        const at = now();
        const channels =
            this.first.get(playlistId) ?? new Map<number, number>();
        const before = channels.get(channelId);
        if (before !== undefined && at - before <= withinMs) {
            if (at - before < minGapMs) return false;
            this.clear(playlistId, channelId);
            return true;
        }
        channels.set(channelId, at);
        this.first.set(playlistId, channels);
        return false;
    }

    /** A clear answer came between two refusals: the count starts again. */
    clear(playlistId: string, channelId: number): void {
        const channels = this.first.get(playlistId);
        if (!channels) return;
        channels.delete(channelId);
        if (channels.size === 0) this.first.delete(playlistId);
    }

    /**
     * The account's channels whose first refusal waits for its second ask
     * and may have it now (at least `minGapMs` old); those older than
     * `withinMs` are forgotten.
     */
    due(playlistId: string, timing: LiveRefusalTiming = {}): Set<number> {
        const { now = Date.now, minGapMs = LIVE_REFUSAL_MIN_GAP_MS } = timing;
        const withinMs = timing.withinMs ?? LIVE_SWEEP_FRESH_MS;
        const at = now();
        const ids = new Set<number>();
        for (const [id, when] of [...(this.first.get(playlistId) ?? [])]) {
            if (at - when > withinMs) this.clear(playlistId, id);
            else if (at - when >= minGapMs) ids.add(id);
        }
        return ids;
    }
}
