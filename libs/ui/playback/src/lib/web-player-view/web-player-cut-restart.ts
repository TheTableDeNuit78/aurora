import { signal } from '@angular/core';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type {
    AskPlaceAfterCut,
    CutStream,
    PlaceAfterCut,
} from '@iptvnator/services';
import { getDiagnosticHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import { readsOverNetwork } from '../playback-diagnostic-panel/playback-offline.util';
import type { PlayingStreamsService } from './playing-streams.service';

/** How long each try waits before it asks for the place and starts again. */
export const CUT_RESTART_DELAYS_MS: readonly number[] = [1_000, 2_000, 3_000];

/** A film that played this long since its last start has its tries back. */
export const CUT_RESTART_SETTLED_MS = 30_000;

/**
 * « Compte plein » is on screen: the place is asked again this often, this
 * many times. One minute, not more: a film must not start by itself in a room
 * he left. Zapping cannot fool it: the provider counts a stream somebody
 * stopped 305 to 307 s more (`RELEASED_STREAM_GRACE_MS`), so a free place
 * means nobody watched for five minutes.
 */
export const PLACE_ASKED_AGAIN_MS = 10_000;
export const PLACE_ASKED_AGAIN_TIMES = 6;

/** `waiting`: before a try; `starting`: the film opens again, no picture yet. */
export type CutRestartPhase = 'waiting' | 'starting';

export interface WebPlayerCutRestartDeps {
    readonly isLive: () => boolean;
    readonly offline: () => boolean;
    /** What is asked about: the stream as its engine reads it. */
    readonly stream: () => CutStream;
    /** The address this view noted in `PlayingStreamsService`. */
    readonly notedUrl: () => string;
    readonly ask: AskPlaceAfterCut;
    readonly places: Pick<PlayingStreamsService, 'placeLost' | 'placeBack'>;
    /** Starts the film again at its second; false when it could not. */
    readonly restart: () => boolean;
    /** Shows the failure, as if it had just come. */
    readonly giveUp: (issue: PlaybackDiagnostic) => void;
}

/**
 * 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B, Hugo, 22 Dec 2026 at 21:35: « B. »):
 * a film or an episode whose connection is cut while it plays starts again by
 * itself, at the same second, three tries — the old Aurora did
 * (`PlayerHost.tsx:2154-2171`), and this app only after a lost network
 * (`whenOnline`, idea 37).
 *
 * Better than the old one, which tried blindly: his provider keeps the most
 * recent connection, and his parents share the account (#2628: « il y avait
 * une deuxième personne sur le compte, donc un de mes parents, mais j'ai pas
 * eu la notif »). Measured on 22 Dec 2026 at 21:52: a second film on the
 * account cuts the first one 7 s later, one place counted all along. So the
 * account is asked before each try, and a place somebody holds ends there:
 * « Compte plein », nothing started, « Réessayer » left to him.
 *
 * Direct has its own restarts, and is never taken here. Nor is a server's
 * answer (404, 403…), a decode failure, a film that never showed a picture,
 * or one he had paused.
 */
export class WebPlayerCutRestart {
    private readonly phaseState = signal<CutRestartPhase | null>(null);
    private readonly fullState = signal(false);
    readonly phase = this.phaseState.asReadonly();
    /** The place is somebody else's: the panel says « Compte plein ». */
    readonly accountFull = this.fullState.asReadonly();

    private tries = 0;
    /** This title showed pictures, before or after a restart. */
    private played = false;
    /** When it played again after its last start. */
    private playingSince: number | null = null;
    /** Nothing can be asked: three tries for the whole title, never more. */
    private blind = false;
    /** One per wait: an answer that comes after it was dropped does nothing. */
    private ticket = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(private readonly deps: WebPlayerCutRestartDeps) {}

    /** True when this failure is a cut the film is brought back from. */
    take(issue: PlaybackDiagnostic): boolean {
        // The dead player may say more than one failure for the same cut.
        if (this.phaseState() === 'waiting') return true;
        if (this.fullState()) return false;
        this.phaseState.set(null);
        if (!this.wasCut(issue)) return false;
        this.deps.places.placeLost(this.deps.notedUrl());
        if (issue.moment?.paused) return false;
        if (
            !this.blind &&
            this.playingSince !== null &&
            Date.now() - this.playingSince >= CUT_RESTART_SETTLED_MS
        )
            this.tries = 0;
        this.playingSince = null;
        return this.wait(issue);
    }

    /** A time report of the film shown. */
    heard(playing: boolean | undefined): void {
        // While it waits, a dead engine may still play what it had buffered.
        if (!playing || this.phaseState() === 'waiting') return;
        this.played = true;
        this.playingSince ??= Date.now();
        if (this.phaseState() === 'starting') this.phaseState.set(null);
    }

    /** The player took its failure back: a stuck film that moves again. */
    recovered(): void {
        if (this.phaseState() !== 'waiting' && !this.fullState()) return;
        this.cancel();
        this.deps.places.placeBack(this.deps.notedUrl());
    }

    /** « Réessayer », or the network back: his start, not this one's. */
    startedByHand(): void {
        this.cancel();
        if (!this.blind) this.tries = 0;
        this.deps.places.placeBack(this.deps.notedUrl());
    }

    /** The view applies a stream; `newTitle`: not the one it had. */
    applied(newTitle: boolean): void {
        if (newTitle) {
            this.tries = 0;
            this.played = false;
            this.playingSince = null;
            this.blind = false;
        }
        // Its own restart is already `starting`: only that one goes on.
        if (newTitle || this.phaseState() !== 'starting') this.cancel();
    }

    cancel(): void {
        this.ticket += 1;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        this.phaseState.set(null);
        this.fullState.set(false);
    }

    private wasCut(issue: PlaybackDiagnostic): boolean {
        return (
            this.played &&
            !this.deps.isLive() &&
            issue.code === PlaybackDiagnosticCode.NetworkError &&
            getDiagnosticHttpStatus(issue) === undefined &&
            readsOverNetwork(issue.sourceUrl) &&
            !this.deps.offline()
        );
    }

    private wait(issue: PlaybackDiagnostic): boolean {
        if (this.tries >= CUT_RESTART_DELAYS_MS.length) return false;
        const delay = CUT_RESTART_DELAYS_MS[this.tries];
        this.tries += 1;
        this.phaseState.set('waiting');
        this.later(delay, (ticket) => this.tryAgain(issue, ticket));
        return true;
    }

    private async tryAgain(
        issue: PlaybackDiagnostic,
        ticket: number
    ): Promise<void> {
        // The network went meanwhile: its return starts the film again.
        if (this.deps.offline()) return this.stopTrying(issue);
        const place = await this.askPlace();
        if (ticket !== this.ticket) return;
        if (place === 'free' || place === 'unknown') {
            this.blind = place === 'unknown';
            return this.start();
        }
        if (place === 'full') {
            this.fullState.set(true);
            this.stopTrying(issue);
            return this.watchPlace(PLACE_ASKED_AGAIN_TIMES);
        }
        // Nobody knows who is there: never started on a doubt.
        if (!this.wait(issue)) this.stopTrying(issue);
    }

    /** « Compte plein » is up: the place asked again, for a minute. */
    private watchPlace(left: number): void {
        if (left <= 0) return;
        this.later(PLACE_ASKED_AGAIN_MS, async (ticket) => {
            const place = this.deps.offline()
                ? 'unreachable'
                : await this.askPlace();
            if (ticket !== this.ticket) return;
            if (place === 'free') this.start();
            else this.watchPlace(left - 1);
        });
    }

    private start(): void {
        this.fullState.set(false);
        this.phaseState.set('starting');
        this.deps.places.placeBack(this.deps.notedUrl());
        if (!this.deps.restart()) this.phaseState.set(null);
    }

    private stopTrying(issue: PlaybackDiagnostic): void {
        this.phaseState.set(null);
        this.deps.giveUp(issue);
    }

    private askPlace(): Promise<PlaceAfterCut> {
        return this.deps
            .ask(this.deps.stream())
            .catch((): PlaceAfterCut => 'unreachable');
    }

    private later(
        delayMs: number,
        run: (ticket: number) => Promise<void>
    ): void {
        const ticket = ++this.ticket;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            this.timer = null;
            void run(ticket);
        }, delayMs);
    }
}
