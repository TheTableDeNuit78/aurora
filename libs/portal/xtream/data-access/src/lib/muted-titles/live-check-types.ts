import type { Signal } from '@angular/core';
import type { LiveMutedSweep, LiveSweepCandidates } from './live-muted-sweep';

/** An Xtream account as the checker asks it. */
export interface LiveCheckAccount {
    readonly id: string;
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    readonly userAgent?: string;
    readonly referrer?: string;
    readonly origin?: string;
}

/** The app's players (`PlayingStreamsService`), given by whoever starts it. */
export interface LiveCheckPlayback {
    readonly playingNow: Signal<readonly string[]>;
    playingUrls(): readonly string[];
    stoppedWithin(withinMs: number, nowMs: number): readonly string[];
}

/** What one screen shows of an account (`LiveSweepCandidates`, each optional). */
export type LiveCheckScreen = Partial<LiveSweepCandidates>;

/** A channel's verdict, as the screens hear it. */
export type LiveCheckVerdict = (
    playlistId: string,
    channelId: number,
    muted: boolean
) => void;

/** A screen's share: the account it shows, and what of it. */
export interface LiveCheckShownOn {
    readonly playlistId: string;
    readonly screen: LiveCheckScreen;
}

/** The checker's own state for one account. */
export interface LiveCheckAccountState {
    account: LiveCheckAccount;
    readonly sweep: LiveMutedSweep;
    formats: string[] | undefined;
    /** C362 c: one place, as the last read of the account said. */
    oneSeat?: boolean;
    recheckTimer: ReturnType<typeof setTimeout> | undefined;
    /** When `recheckTimer` fires (C362 c: a sooner one replaces it). */
    recheckDueAt?: number;
    recheckRunning: boolean;
    recheckAsk: AbortController | null;
    /** The channel the minute recheck is asking (C239 r). */
    recheckAsking: number | null;
    readonly recheckedAt: Map<number, number>;
    /** Asked without a clear answer (a refusal, a 5xx, nothing in 5 s). */
    readonly unclear: Set<number>;
}
