import { Signal, computed, effect, untracked } from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';
import type { ControlsJumps } from './controls-jumps';
import type {
    PlayerChannelZapDirection,
    PlayerChannelZapHost,
} from './player-channel-zap';
import type {
    PlayerControlsState,
    PlayerController,
    PlayerMediaTitle,
} from './player-controls.model';

/**
 * How far « suivant » / « précédent » jump when there is no episode or
 * channel to go to: three steps of the arrow keys (5 s each).
 */
export const MEDIA_KEY_SEEK_SECONDS = 15;

/** The media-session actions the keyboard's media keys reach (idea 38). */
export const MEDIA_KEY_ACTIONS = [
    'play',
    'pause',
    'nexttrack',
    'previoustrack',
] as const satisfies readonly MediaSessionAction[];

export interface ControlsMediaKeysDeps {
    /** The controls answer the keys: shortcuts on and the chrome shown. */
    readonly enabled: Signal<boolean>;
    readonly mediaTitle: Signal<PlayerMediaTitle | null>;
    readonly isPaused: () => boolean;
    readonly togglePlay: () => void;
    readonly canNextEpisode: () => boolean;
    readonly nextEpisode: () => void;
    readonly hasPreviousChannel: () => boolean;
    readonly previousChannel: () => void;
    /**
     * Live, in a list (C151): tunes the channel after or before the one
     * playing and says true; false when there is no such list, and the key
     * goes on to what comes after. Absent outside a host with a list.
     */
    readonly zapChannel?: (direction: PlayerChannelZapDirection) => boolean;
    readonly canSeek: () => boolean;
    readonly seekBy: (seconds: number) => void;
    /** Where the film is; null on what has no timeline (a live channel). */
    readonly position?: Signal<MediaPositionState | null>;
    readonly seekTo?: (seconds: number) => void;
    /** The page's media session; tests pass a fake. */
    readonly session?: () => MediaSession | null;
}

/** What the player controls give their media keys. */
export interface MediaKeysControls {
    readonly shortcutsEnabled: Signal<boolean>;
    readonly showControls: Signal<boolean>;
    readonly mediaTitle: Signal<PlayerMediaTitle | null>;
    readonly isPaused: Signal<boolean>;
    readonly state: Signal<PlayerControlsState>;
    readonly canSeek: Signal<boolean>;
    readonly jumps: Pick<ControlsJumps, 'refuse'>;
    readonly controller: Signal<PlayerController>;
    readonly previousChannel: Signal<string | null>;
    readonly topChrome: { goBackToPreviousChannel(): void };
    /** The live host's list, when it gives one (`PLAYER_CHANNEL_ZAP`). */
    readonly channelZap: PlayerChannelZapHost | null;
    togglePlay(): void;
    requestNextEpisode(): void;
    seekBy(seconds: number): void;
}

/**
 * The media keys of the player controls, which pass themselves while their
 * fields are still being set: every member is read when a key is pressed or
 * an effect runs, never here.
 */
export function mediaKeysOf(
    controls: MediaKeysControls
): ControlsMediaKeysDeps {
    return {
        enabled: computed(
            () => controls.shortcutsEnabled() && controls.showControls()
        ),
        mediaTitle: computed(() => controls.mediaTitle()),
        isPaused: () => controls.isPaused(),
        togglePlay: () => controls.togglePlay(),
        canNextEpisode: () => controls.state().canNextEpisode,
        nextEpisode: () => controls.requestNextEpisode(),
        hasPreviousChannel: () => controls.previousChannel() !== null,
        previousChannel: () => controls.topChrome.goBackToPreviousChannel(),
        zapChannel: (direction) =>
            controls.channelZap?.zapChannel(direction) ?? false,
        canSeek: () => controls.canSeek(),
        seekBy: (seconds) => controls.seekBy(seconds),
        position: computed(() => {
            const state = controls.state();
            return controls.canSeek() && state.durationSeconds
                ? {
                      position: state.positionSeconds,
                      duration: state.durationSeconds,
                      playbackRate: state.playbackSpeed,
                  }
                : null;
        }),
        seekTo: (seconds) => {
            if (!controls.jumps.refuse() && controls.canSeek()) {
                controls.controller().commands.seekTo(seconds);
            }
        },
    };
}

/**
 * The keyboard's media keys (lecture/pause, suivant, précédent) for the
 * player drawn in the page (HTML5) — idea 38.
 *
 * Through the page's media session, not a global shortcut: Windows sends the
 * keys to the session that plays, so they stay with any other application
 * the rest of the time, and nothing is taken from a program that already
 * holds them. « Suivant » is the next episode; live, the next channel of
 * the list the channel plays from, round at its end (C151, Hugo, 27 Nov 2026
 * at 02:12: « passer à la prochaine chaîne »), else, without a list, the
 * channel last watched (as ⌫); else 15 s forward. « Précédent » is the
 * channel before in that list (02:21: « il doit aller à la chaîne
 * d'avant »), else the channel last watched, else 15 s back. The title shows
 * in the Windows media overlay.
 *
 * One session per page: the last controls enabled hold it; when they go, the
 * ones before take it back.
 *
 * In the phone app the session is `phone.js`'s, which Android shows outside
 * the app (`MediaButtons.java`): it is also told where the film is, and moves
 * it. Not on the PC, whose keys have no use for it.
 */
export class ControlsMediaKeys {
    private static readonly holders: ControlsMediaKeys[] = [];

    constructor(private readonly deps: ControlsMediaKeysDeps) {
        effect((onCleanup) => {
            if (!deps.enabled()) {
                return;
            }
            const session = (deps.session ?? pageMediaSession)();
            if (!session) {
                return;
            }
            untracked(() => this.hold(session));
            onCleanup(() => this.release(session));
        });
        effect(() => {
            const title = deps.mediaTitle();
            if (!deps.enabled()) {
                return;
            }
            const session = (deps.session ?? pageMediaSession)();
            if (session && this.isHolder()) {
                untracked(() => describe(session, title));
            }
        });
        if (phoneApp()) {
            effect(() => {
                deps.position?.();
                if (!deps.enabled()) {
                    return;
                }
                const session = (deps.session ?? pageMediaSession)();
                if (session && this.isHolder()) {
                    this.place(session);
                }
            });
        }
    }

    private hold(session: MediaSession): void {
        const holders = ControlsMediaKeys.holders;
        const index = holders.indexOf(this);
        if (index >= 0) {
            holders.splice(index, 1);
        }
        holders.push(this);
        this.install(session);
    }

    private release(session: MediaSession): void {
        const holders = ControlsMediaKeys.holders;
        const index = holders.indexOf(this);
        if (index < 0) {
            return;
        }
        const wasHolder = index === holders.length - 1;
        holders.splice(index, 1);
        if (!wasHolder) {
            return;
        }
        const previous = holders[holders.length - 1];
        if (previous) {
            previous.install(session);
            return;
        }
        for (const action of MEDIA_KEY_ACTIONS) {
            setHandler(session, action, null);
        }
        describe(session, null);
        if (phoneApp()) {
            setHandler(session, 'seekto', null);
            session.setPositionState();
        }
    }

    private isHolder(): boolean {
        const holders = ControlsMediaKeys.holders;
        return holders[holders.length - 1] === this;
    }

    private install(session: MediaSession): void {
        setHandler(session, 'play', () => this.play());
        setHandler(session, 'pause', () => this.pause());
        setHandler(session, 'nexttrack', () => this.next());
        setHandler(session, 'previoustrack', () => this.previous());
        describe(
            session,
            untracked(() => this.deps.mediaTitle())
        );
        if (phoneApp()) {
            this.place(session);
        }
    }

    /** The phone app's card: the film's bar, or none on a live channel. */
    private place(session: MediaSession): void {
        const position = untracked(() => this.deps.position?.() ?? null);
        setHandler(
            session,
            'seekto',
            position
                ? ({ seekTime }) => this.deps.seekTo?.(seekTime ?? 0)
                : null
        );
        session.setPositionState(position ?? undefined);
    }

    play(): void {
        if (this.deps.isPaused()) {
            this.deps.togglePlay();
        }
    }

    pause(): void {
        if (!this.deps.isPaused()) {
            this.deps.togglePlay();
        }
    }

    next(): void {
        if (this.deps.canNextEpisode()) {
            this.deps.nextEpisode();
        } else if (this.deps.zapChannel?.('next')) {
            // Tuned: the next channel of the list.
        } else if (this.deps.hasPreviousChannel()) {
            this.deps.previousChannel();
        } else if (this.deps.canSeek()) {
            this.deps.seekBy(MEDIA_KEY_SEEK_SECONDS);
        }
    }

    previous(): void {
        if (this.deps.zapChannel?.('previous')) {
            // Tuned: the channel before in the list.
        } else if (this.deps.hasPreviousChannel()) {
            this.deps.previousChannel();
        } else if (this.deps.canSeek()) {
            this.deps.seekBy(-MEDIA_KEY_SEEK_SECONDS);
        }
    }
}

function pageMediaSession(): MediaSession | null {
    return typeof navigator !== 'undefined' && 'mediaSession' in navigator
        ? navigator.mediaSession
        : null;
}

/** Chromium throws on an action it does not know; a missing key is no harm. */
function setHandler(
    session: MediaSession,
    action: MediaSessionAction,
    handler: MediaSessionActionHandler | null
): void {
    try {
        session.setActionHandler(action, handler);
    } catch {
        // Unsupported action in this engine: that key stays the system's.
    }
}

function describe(session: MediaSession, title: PlayerMediaTitle | null): void {
    if (typeof MediaMetadata !== 'function') {
        return;
    }
    const primary = title?.primary?.trim();
    session.metadata = primary
        ? new MediaMetadata({
              title: primary,
              artist: title?.secondary?.trim() || 'Aurora',
          })
        : null;
}
