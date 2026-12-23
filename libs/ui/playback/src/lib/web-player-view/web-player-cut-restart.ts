import { signal } from '@angular/core';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type {
    AskPlaceAfterCut,
    CutStream,
    NotePlaybackCut,
    PlaceAfterCut,
} from '@iptvnator/services';
import type { PlaybackCut } from '@iptvnator/shared/interfaces';
import type { DiagnosticCutFacts } from '../playback-diagnostic-panel/playback-diagnostic-report.util';
import { getDiagnosticHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import { readsOverNetwork } from '../playback-diagnostic-panel/playback-offline.util';
import type { PlayingStreamsService } from './playing-streams.service';

/** How long each try waits before it asks for the place and starts again. */
export const CUT_RESTART_DELAYS_MS: readonly number[] = [1_000, 2_000, 3_000];

/**
 * 3R-RECONNEXION-SANS-FIN-F1: how long the film opened again may stay without
 * a picture before its failure is shown. A provider that takes the connection
 * and sends nothing raises no error, and the player counts a stuck film only
 * once it played (`mayStall`): « Reconnexion… » stayed for ever, without
 * « Réessayer ». His provider plays again in 0.15 to 0.52 s
 * (`STALL_NOTICE_SECONDS`).
 */
export const CUT_RESTART_OPENING_MS = 20_000;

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
    /** Told of each cut once it is over, for the PC to keep. */
    readonly note: NotePlaybackCut;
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
 *
 * 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1: each cut is noted once, with its end, and
 * the panel's copied diagnostic says what the account answered (`facts`).
 */
export class WebPlayerCutRestart {
    private readonly phaseState = signal<CutRestartPhase | null>(null);
    private readonly fullState = signal(false);
    private readonly factsState = signal<DiagnosticCutFacts | null>(null);
    readonly phase = this.phaseState.asReadonly();
    /** The place is somebody else's: the panel says « Compte plein ». */
    readonly accountFull = this.fullState.asReadonly();
    /** What was asked and tried for the failure shown; null: it is not a cut. */
    readonly facts = this.factsState.asReadonly();

    private tries = 0;
    /** This title showed pictures, before or after a restart. */
    private played = false;
    /** When it played again after its last start. */
    private playingSince: number | null = null;
    /** Nothing can be asked: three tries for the whole title, never more. */
    private blind = false;
    /** The provider let this film go, and it was not started since. */
    private lost = false;
    /** Shown as failed while its connection stayed open, no picture since. */
    private silent = false;
    /** One per wait: an answer that comes after it was dropped does nothing. */
    private ticket = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;

    /** The cut not over yet: when, and at which second. */
    private open: Pick<
        PlaybackCut,
        'at' | 'positionSeconds' | 'durationSeconds'
    > | null = null;
    /** Pictures since the last cut: a failure without them is the same cut. */
    private playedSinceCut = false;
    /** The last answer for this cut, and its tries (`tries`: the budget). */
    private place: PlaceAfterCut | null = null;
    private attempts = 0;

    constructor(private readonly deps: WebPlayerCutRestartDeps) {}

    /** True when this failure is a cut the film is brought back from. */
    take(issue: PlaybackDiagnostic): boolean {
        // The dead player may say more than one failure for the same cut.
        if (this.phaseState() === 'waiting') return true;
        if (this.fullState()) return false;
        this.phaseState.set(null);
        if (!this.wasCut(issue)) {
            // Started again, and refused another way (403, 404…).
            if (this.open) this.finish('failed');
            else this.factsState.set(null);
            return false;
        }
        this.openCut(issue);
        if (this.deps.offline()) {
            this.finish('offline');
            return false;
        }
        this.lost = true;
        this.deps.places.placeLost(this.deps.notedUrl());
        // The silent connection closed at last: its panel is up already.
        if (this.silent) return true;
        if (issue.moment?.paused) {
            this.finish('paused');
            return false;
        }
        if (
            !this.blind &&
            this.playingSince !== null &&
            Date.now() - this.playingSince >= CUT_RESTART_SETTLED_MS
        )
            this.tries = 0;
        this.playingSince = null;
        if (this.wait(issue)) return true;
        this.finish('failed');
        return false;
    }

    /** A time report of the film shown. */
    heard(playing: boolean | undefined): void {
        // Until it starts again, a dead engine may still play what it had
        // buffered.
        if (!playing || this.lost) return;
        this.played = true;
        this.playedSinceCut = true;
        this.silent = false;
        this.playingSince ??= Date.now();
        if (this.phaseState() !== 'starting') return;
        this.phaseState.set(null);
        this.finish('restarted');
    }

    /** The player took its failure back: a stuck film that moves again. */
    recovered(): void {
        if (!this.lost) return;
        this.finish('restarted');
        this.cancel();
        this.giveBack();
    }

    /** « Réessayer », or the network back: his start, not this one's. */
    startedByHand(): void {
        this.cancel();
        if (!this.blind) this.tries = 0;
        this.attempts = 0;
        this.place = null;
        this.giveBack();
    }

    /** The view applies a stream; `newTitle`: not the one it had. */
    applied(newTitle: boolean): void {
        if (newTitle) {
            this.tries = 0;
            this.played = false;
            this.playingSince = null;
            this.blind = false;
            this.lost = false;
        }
        // Its own restart is already `starting`: only that one goes on.
        if (newTitle || this.phaseState() !== 'starting') this.cancel();
    }

    cancel(): void {
        this.ticket += 1;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        this.silent = false;
        this.phaseState.set(null);
        this.fullState.set(false);
        this.finish('left');
    }

    private wasCut(issue: PlaybackDiagnostic): boolean {
        return (
            this.played &&
            !this.deps.isLive() &&
            issue.code === PlaybackDiagnosticCode.NetworkError &&
            getDiagnosticHttpStatus(issue) === undefined &&
            readsOverNetwork(issue.sourceUrl)
        );
    }

    private wait(issue: PlaybackDiagnostic): boolean {
        if (this.tries >= CUT_RESTART_DELAYS_MS.length) return false;
        const delay = CUT_RESTART_DELAYS_MS[this.tries];
        this.tries += 1;
        this.attempts += 1;
        this.phaseState.set('waiting');
        this.later(delay, (ticket) => this.tryAgain(issue, ticket));
        return true;
    }

    private async tryAgain(
        issue: PlaybackDiagnostic,
        ticket: number
    ): Promise<void> {
        // The network went meanwhile: its return starts the film again.
        if (this.deps.offline()) return this.stopTrying(issue, 'offline');
        const place = await this.askPlace();
        if (ticket !== this.ticket) return;
        this.place = place;
        if (place === 'free' || place === 'unknown') {
            this.blind = place === 'unknown';
            return this.start(issue);
        }
        if (place === 'full') {
            this.fullState.set(true);
            this.stopTrying(issue, 'full');
            return this.watchPlace(issue, PLACE_ASKED_AGAIN_TIMES);
        }
        // Nobody knows who is there: never started on a doubt.
        if (!this.wait(issue)) this.stopTrying(issue, 'failed');
    }

    /** « Compte plein » is up: the place asked again, for a minute. */
    private watchPlace(issue: PlaybackDiagnostic, left: number): void {
        if (left <= 0) return;
        this.later(PLACE_ASKED_AGAIN_MS, async (ticket) => {
            const place = this.deps.offline()
                ? 'unreachable'
                : await this.askPlace();
            if (ticket !== this.ticket) return;
            if (place !== 'free') return this.watchPlace(issue, left - 1);
            this.place = place;
            this.start(issue);
        });
    }

    private start(issue: PlaybackDiagnostic): void {
        this.fullState.set(false);
        this.phaseState.set('starting');
        this.giveBack();
        if (!this.deps.restart()) {
            this.phaseState.set(null);
            this.finish('left');
            return;
        }
        // Not started once more: a slow provider may still answer, and its
        // first picture takes the panel away.
        this.later(CUT_RESTART_OPENING_MS, async () => {
            if (this.phaseState() !== 'starting') return;
            this.silent = true;
            this.stopTrying(issue, this.deps.offline() ? 'offline' : 'failed');
        });
    }

    private stopTrying(
        issue: PlaybackDiagnostic,
        end: PlaybackCut['end']
    ): void {
        this.phaseState.set(null);
        // Before the panel, which says it.
        this.finish(end);
        this.deps.giveUp(issue);
    }

    /** The film is his again: its place too. */
    private giveBack(): void {
        if (!this.lost) return;
        this.lost = false;
        this.deps.places.placeBack(this.deps.notedUrl());
    }

    private openCut({ moment }: PlaybackDiagnostic): void {
        if (!this.playedSinceCut) return;
        this.playedSinceCut = false;
        this.place = null;
        this.attempts = 0;
        this.open = {
            at: Date.now(),
            positionSeconds: wholeSeconds(moment?.positionSeconds),
            durationSeconds: wholeSeconds(moment?.durationSeconds),
        };
    }

    /** Notes the cut, once; what the panel says of it, while it is up. */
    private finish(end: PlaybackCut['end']): void {
        const { open, place, attempts } = this;
        this.factsState.set(
            end === 'restarted' || end === 'left' ? null : { place, attempts }
        );
        if (!open) return;
        this.open = null;
        this.deps.note({ ...open, place, attempts, end });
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

function wholeSeconds(value: number | undefined): number | null {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.floor(value)
        : null;
}
