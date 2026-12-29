import {
    DestroyRef,
    Signal,
    computed,
    effect,
    inject,
    untracked,
} from '@angular/core';
import { isLocalFilmUrl } from '@iptvnator/shared/interfaces';
import type { ControlsTimeline } from './controls-timeline';
import type { ControlsTimelineLabel } from './controls-timeline-label';
import { PLAYER_TITLE_SOURCE } from './controls-title-memory';
import { type FilmPicture, prepareFilmPictures } from './film-picture';
import { LocalFilmFrames } from './local-film-frames';
import { PLAYER_COMING_FILM } from './player-coming-film.component';
import type { PlayerControlsState } from './player-controls.model';
import { SeenFilmPictures } from './seen-film-pictures';
import { isTouchPhone } from './touch-phone';

/** The controls component, as far as the picture reads it. */
export interface ControlsTimelinePictureDeps {
    readonly state: Signal<PlayerControlsState>;
    readonly canSeek: Signal<boolean>;
    readonly timeline: Pick<ControlsTimeline, 'duration' | 'scrubPosition'>;
    readonly timelineLabel: Pick<ControlsTimelineLabel, 'pointerSeconds'>;
    readonly playerSurface: Signal<HTMLElement | null>;
}

/**
 * Idea 36: the film's picture at the moment under the pointer, above the
 * bar, to find a scene again. A film on this PC's disk shows any moment
 * ({@link LocalFilmFrames}); one that streams, what was already seen
 * ({@link SeenFilmPictures}); elsewhere the label keeps its time alone.
 * Nothing live, where the bar is not the film's, and nothing on a phone.
 */
export class ControlsTimelinePicture {
    private readonly seen = inject(SeenFilmPictures);
    private readonly title = inject(PLAYER_TITLE_SOURCE, { optional: true });
    private readonly coming = inject(PLAYER_COMING_FILM, { optional: true });
    private readonly frames = new LocalFilmFrames();
    private readonly phone = isTouchPhone();

    /** The bar is the film's own. */
    private readonly onFilm = computed(
        () => !this.phone && this.deps.canSeek() && !this.deps.state().isLive
    );

    /**
     * Under the pointer, or where a drag would go. Not where the keyboard
     * holds the slider: the film itself is there.
     */
    private readonly seconds = computed(() => {
        const seconds = this.onFilm()
            ? (this.deps.timelineLabel.pointerSeconds() ??
              this.deps.timeline.scrubPosition())
            : null;
        const arrived = this.coming?.rest()?.arrived ?? 1;
        return seconds !== null &&
            seconds <= arrived * this.deps.timeline.duration()
            ? seconds
            : null;
    });

    readonly picture = computed<FilmPicture | null>(() => {
        const seconds = this.seconds();
        const key = this.title?.playbackSessionKey();
        if (seconds === null) {
            return null;
        }
        return (
            this.frames.picture() ?? (key ? this.seen.at(key, seconds) : null)
        );
    });

    constructor(private readonly deps: ControlsTimelinePictureDeps) {
        effect((onCleanup) => {
            const surface = this.phone ? null : this.deps.playerSurface();
            // A video's events do not bubble: heard on their way down.
            surface?.addEventListener('loadeddata', this.prepare, true);
            onCleanup(() =>
                surface?.removeEventListener('loadeddata', this.prepare, true)
            );
        });
        effect(() => {
            const { positionSeconds } = this.deps.state();
            if (this.onFilm()) {
                untracked(() => this.takeSeen(positionSeconds));
            }
        });
        effect(() => {
            const seconds = this.seconds();
            untracked(() => this.follow(seconds));
        });
        inject(DestroyRef).onDestroy(() => {
            this.frames.close();
            this.seen.leave();
        });
    }

    /** A film opens: its first picture must not stop it later. */
    private readonly prepare = ({ target }: Event): void => {
        if (target instanceof HTMLVideoElement && !this.deps.state().isLive) {
            prepareFilmPictures(target);
        }
    };

    private takeSeen(seconds: number): void {
        const key = this.title?.playbackSessionKey();
        if (key) {
            this.seen.take(key, seconds, () => {
                const video = this.video();
                return isLocalFilmUrl(video?.currentSrc) ? null : video;
            });
        }
    }

    private follow(seconds: number | null): void {
        const file = seconds === null ? '' : this.file();
        if (seconds !== null && file) {
            this.frames.show(file, seconds);
        } else {
            this.frames.rest();
        }
    }

    /**
     * The address of the film's file, if it is on this PC's disk. The title
     * says it too while the player reads the relay that converts its sound:
     * the picture needs none.
     */
    private file(): string {
        const video = this.video();
        const title = this.title?.resolvedPlayback?.().streamUrl;
        return (video && [video.currentSrc, title].find(isLocalFilmUrl)) || '';
    }

    private video(): HTMLVideoElement | null {
        return this.deps.playerSurface()?.querySelector('video') ?? null;
    }
}
