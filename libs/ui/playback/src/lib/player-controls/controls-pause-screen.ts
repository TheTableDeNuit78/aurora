import {
    DestroyRef,
    Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { titleDisplay } from '@iptvnator/shared/interfaces';
import type {
    PlayerControlsState,
    PlayerMediaTitle,
} from './player-controls.model';

/** How long a pause lasts before the screen recalls what is playing. */
export const PAUSE_SCREEN_DELAY_MS = 3000;

export interface ControlsPauseScreenDeps {
    readonly state: Signal<PlayerControlsState>;
    readonly mediaTitle: Signal<PlayerMediaTitle | null>;
    /**
     * Something else holds the picture — the settings, « À suivre » (as the
     * old player's « next episode ») — or the player is too small for it.
     */
    readonly covered: Signal<boolean>;
}

/** What the pause screen writes, ready for its template. */
export interface PauseScreenView {
    readonly title: string;
    /** « Saison 2, épisode 3 », when both numbers are known. */
    readonly season: number | null;
    readonly episode: number | null;
    /** The episode's code when its season is not (« E03 »). */
    readonly label: string | null;
    /** The episode's own name, after « — ». */
    readonly episodeTitle: string | null;
    /** A film's year, in place of the episode's line. */
    readonly year: string | null;
    readonly overview: string | null;
}

/**
 * Idea 24, « Tu regardes »: paused for 3 s, the picture darkens and recalls
 * the title, the episode and its summary. A real pause only — neither before
 * the first frame nor at the end, never on a live channel — and the screen
 * leaves at once when playback resumes. It never takes the pointer: a click
 * on the picture still plays.
 */
export class ControlsPauseScreen {
    private readonly longPause = signal(false);
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(private readonly deps: ControlsPauseScreenDeps) {
        inject(DestroyRef).onDestroy(() => this.clear());
        effect(() => {
            const paused = this.paused();
            untracked(() => {
                this.clear();
                this.longPause.set(false);
                if (paused) {
                    this.timer = setTimeout(
                        () => this.longPause.set(true),
                        PAUSE_SCREEN_DELAY_MS
                    );
                }
            });
        });
    }

    private readonly paused = computed(() => {
        const state = this.deps.state();
        return (
            state.status === 'paused' &&
            !state.isLive &&
            state.positionSeconds > 0
        );
    });

    readonly view = computed<PauseScreenView | null>(() => {
        const media = this.deps.mediaTitle();
        const details = media?.pause;
        const primary = media?.primary.trim();
        if (!details || !primary) {
            return null;
        }
        // The name as the showcase and the cards write it, without the
        // provider's language tag, quality tags or closing year — « FR -
        // The Godfather (1972) » → « The Godfather »; the top of the
        // player keeps the name as it is.
        const shown = titleDisplay(primary);
        const season = positive(details.season);
        const episode = positive(details.episode);
        const numbered = season !== null && episode !== null;
        const label = numbered ? null : text(media?.secondary);
        return {
            title: shown.name,
            season: numbered ? season : null,
            episode: numbered ? episode : null,
            label,
            episodeTitle: text(details.episodeTitle),
            // A film's line: its year, else the one its name closed with.
            year:
                text(details.year) ??
                (numbered || label || shown.year === null
                    ? null
                    : String(shown.year)),
            overview: text(details.overview),
        };
    });

    readonly visible = computed(
        () =>
            this.longPause() &&
            this.paused() &&
            this.view() !== null &&
            !this.deps.covered()
    );

    private clear(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }
}

function positive(value: number | null | undefined): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : null;
}

function text(value: string | null | undefined): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
}

/** What the player controls give their pause screen. */
export interface PauseScreenControls {
    readonly state: Signal<PlayerControlsState>;
    readonly mediaTitle: Signal<PlayerMediaTitle | null>;
    readonly showControls: Signal<boolean>;
    readonly settings: { readonly isOpen: Signal<boolean> };
    readonly upNextCard: { readonly item: Signal<unknown> };
}

/**
 * The pause screen of the player controls, which pass themselves while
 * their fields are still being set: each member is read when it is used.
 * A small player keeps it, smaller (its stylesheet's container queries):
 * the old player only left it out of its mini-player, and an inline player
 * on a detail page is often under the compact width.
 */
export function pauseScreenOf(
    controls: PauseScreenControls
): ControlsPauseScreenDeps {
    return {
        state: computed(() => controls.state()),
        mediaTitle: computed(() => controls.mediaTitle()),
        covered: computed(
            () =>
                !controls.showControls() ||
                controls.settings.isOpen() ||
                controls.upNextCard.item() !== null
        ),
    };
}
