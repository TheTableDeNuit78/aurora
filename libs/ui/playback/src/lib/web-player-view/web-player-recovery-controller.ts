import {
    computed,
    signal,
    untracked,
    type Signal,
    type WritableSignal,
} from '@angular/core';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import {
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { ListedSound } from '../html-video-player/html-video-list-sound';
import { getDiagnosticHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import {
    readsOverNetwork,
    TRANSPORT_FAILURES,
} from '../playback-diagnostic-panel/playback-offline.util';
import type {
    PlaybackBinding,
    PlaybackRecoverySession,
} from './playback-recovery-session';
import type { WebPlayerApplicationHandoffCoordinator } from './web-player-application-handoff';
import type { WebPlayerApplicationToken } from './web-player-application-state';
import type { WebPlayerLiveAutoFormat } from './web-player-live-auto-format';
import { createWebPlayerRecommendations } from './web-player-recovery-policy';

export interface WebPlayerRecoveryControllerDeps {
    readonly recoverySession: PlaybackRecoverySession;
    readonly applicationHandoff: WebPlayerApplicationHandoffCoordinator;
    readonly playbackSessionKey: Signal<string>;
    readonly playback: Signal<ResolvedPortalPlayback | null>;
    readonly streamUrl: Signal<string>;
    readonly startTime: Signal<number>;
    readonly selectedPlayer: Signal<VideoPlayer>;
    readonly reloadToken: WritableSignal<number>;
    readonly playbackApplicationToken: Signal<WebPlayerApplicationToken>;
    readonly resolvedIsLive: Signal<boolean>;
    readonly alternativeSourceCount: () => number;
    /** A channel's other address, under « Auto ». */
    readonly liveFormat: Pick<
        WebPlayerLiveAutoFormat,
        'tryFallback' | 'playTs'
    >;
    /** The device says now it has no network. */
    readonly offline: () => boolean;
    readonly emitPlaybackFailed: (code: PlaybackDiagnosticCode) => void;
    /**
     * 3R-FILM-COUPE-REPART-SEUL-F1: true when a cut film is being brought
     * back — the failure stays unsaid until that is given up.
     */
    readonly tryCutRestart?: (issue: PlaybackDiagnostic) => boolean;
    /** The player took its failure back. */
    readonly recovered?: () => void;
}

/**
 * Owns the web player view's diagnostic/recovery surface: diagnostic
 * ownership, retry, and session sync. The component remains the
 * template-facing facade and delegates here.
 */
export class WebPlayerRecoveryController {
    readonly playbackDiagnostic = signal<PlaybackDiagnostic | null>(null);
    // Diagnostic ownership follows raw intent so an old action disappears;
    // the application effect then clears its backing state before handoff.
    // Keep this token opaque: it must never retain playback payload fields.
    readonly diagnosticIntentToken = computed<WebPlayerApplicationToken>(() => {
        if (this.deps.playback() === null) {
            void this.deps.streamUrl();
            void this.deps.startTime();
        }
        void this.deps.selectedPlayer();
        void this.deps.reloadToken();
        return Symbol();
    });
    private readonly diagnosticOwnerToken =
        signal<WebPlayerApplicationToken | null>(null);
    /**
     * The failure shown came while the device had no network: the cut is its
     * cause, whatever its name (3R-FILM-LANCE-HORS-LIGNE-REPART-PAS-F4).
     */
    private failedOffline = false;
    private playbackState?: {
        token: WebPlayerApplicationToken;
        ended: boolean;
    };
    readonly visiblePlaybackDiagnostic = computed(() =>
        this.diagnosticOwnerToken() !== this.diagnosticIntentToken()
            ? null
            : this.playbackDiagnostic()
    );
    readonly recommendations = computed(() => {
        const binding = this.deps.recoverySession.activeBinding();
        const token = this.deps.playbackApplicationToken();
        return createWebPlayerRecommendations({
            diagnostic: this.visiblePlaybackDiagnostic(),
            binding:
                binding && this.deps.applicationHandoff.owns(binding, token)
                    ? binding
                    : null,
            isLive: this.deps.resolvedIsLive(),
            alternativeSourceCount: this.deps.alternativeSourceCount(),
        });
    });

    constructor(private readonly deps: WebPlayerRecoveryControllerDeps) {}

    recordTimeUpdate(
        token: WebPlayerApplicationToken,
        playing?: boolean
    ): boolean {
        if (!playing) return false;
        if (this.playbackState?.token === token && !this.playbackState.ended)
            return false;
        this.playbackState = { token, ended: false };
        return true;
    }

    recordEnd(token: WebPlayerApplicationToken): void {
        this.playbackState = { token, ended: true };
    }

    readonly hasStartedPlayback = (): boolean => {
        const token = this.deps.playbackApplicationToken();
        return (
            this.playbackState?.token === token &&
            !this.playbackState.ended &&
            !this.visiblePlaybackDiagnostic()
        );
    };

    /**
     * Whether a retry makes sense. After a network cut (idea 37), only for
     * what the cut broke: a network failure no server answered — an HTTP
     * code means one did (404, a busy server…) —, a stream that could not
     * even start without a network, or a live stream that stopped; never a
     * film that simply ended.
     */
    canRetry(afterCut = false): boolean {
        const issue = this.visiblePlaybackDiagnostic();
        if (!afterCut) return this.hasEnded() || !!issue;
        if (!issue) return this.deps.resolvedIsLive() && this.hasEnded();
        return (
            getDiagnosticHttpStatus(issue) === undefined &&
            (issue.code === PlaybackDiagnosticCode.NetworkError ||
                (this.failedOffline && TRANSPORT_FAILURES.has(issue.code)))
        );
    }

    private hasEnded(): boolean {
        return (
            !!this.playbackState?.ended &&
            this.playbackState.token === this.deps.playbackApplicationToken()
        );
    }

    handlePlaybackIssue(
        issue: PlaybackDiagnostic | null,
        binding: PlaybackBinding
    ): void {
        const { recoverySession, applicationHandoff } = this.deps;
        this.syncSession();
        if (!recoverySession.accepts(binding)) {
            return;
        }
        if (
            !applicationHandoff.owns(
                binding,
                this.deps.playbackApplicationToken()
            )
        ) {
            this.leaveAddress();
            return;
        }
        if (!issue) {
            recoverySession.settle(binding);
            this.clearDiagnostic();
            this.deps.recovered?.();
            return;
        }
        if (this.deps.liveFormat.tryFallback(issue)) {
            this.leaveAddress();
            return;
        }
        if (!recoverySession.recordFailure(binding)) {
            return;
        }
        // The last picture stays: the engine is let go at the restart only.
        if (this.deps.tryCutRestart?.(issue)) return;
        this.showFailure(issue);
    }

    /**
     * DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7: what the player of `binding`
     * tells of a list whose sound does not play. Never a player replaced:
     * the channel shown is not its own. False: the channel stays on its list.
     */
    soundUnheard(binding: PlaybackBinding): (sound: ListedSound) => boolean {
        return (sound) => {
            this.syncSession();
            const token = this.deps.playbackApplicationToken();
            if (!this.deps.applicationHandoff.owns(binding, token)) return true;
            const leaves = this.deps.liveFormat.playTs(sound);
            if (leaves) this.leaveAddress();
            return leaves;
        };
    }

    /** The channel goes to another address: its player's words are over. */
    private leaveAddress(): void {
        this.deps.applicationHandoff.invalidate();
        this.deps.recoverySession.clearPlaybackBinding();
        this.clearDiagnostic();
    }

    showFailure(issue: PlaybackDiagnostic): void {
        // A film opened again that stays silent is given up without a word of
        // its player: its start is over, or « Réessayer » would do nothing.
        const binding = this.deps.recoverySession.activeBinding();
        if (binding) this.deps.recoverySession.recordFailure(binding);
        this.failedOffline =
            readsOverNetwork(issue.sourceUrl) && this.deps.offline();
        this.diagnosticOwnerToken.set(this.diagnosticIntentToken());
        this.playbackDiagnostic.set(issue);
        this.deps.emitPlaybackFailed(issue.code);
    }

    /** False when nothing plays here that could start again. */
    retryPlayback(): boolean {
        if (!this.deps.recoverySession.beginRetry()) {
            return false;
        }
        this.deps.reloadToken.update((value) => value + 1);
        return true;
    }

    syncSession(): void {
        const sessionKey = this.deps.playbackSessionKey();
        if (
            untracked(() => this.deps.recoverySession.syncSession(sessionKey))
        ) {
            this.clearDiagnostic();
        }
    }

    clearDiagnostic(): void {
        this.diagnosticOwnerToken.set(null);
        this.playbackDiagnostic.set(null);
    }
}
