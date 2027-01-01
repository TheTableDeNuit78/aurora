import { effect, inject, untracked } from '@angular/core';
import { Router } from '@angular/router';
import {
    clearPlayOnArrival,
    readPlayOnArrival,
    type SeriesQuickStartAction,
} from '@iptvnator/portal/shared/util';
import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import type { SerialDetailsPlaybackPositionState } from './serial-details-playback-position-state';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import { XTREAM_SERIES_RESUME_TARGET } from './serial-details-resume-target.token';

/** What the series' page shows, and its own start. */
interface ArrivalPage {
    readonly playlistId: () => string;
    readonly series: () => XtreamSerieDetailsView | null;
    readonly quickStart: () => SeriesQuickStartAction | null;
    readonly positions: SerialDetailsPlaybackPositionState;
    readonly play: (episode: XtreamSerieEpisode) => void;
}

/** The page opened to play an episode: « Reprendre », « ▶ Lire ». */
export class SerialDetailsArrival {
    private readonly resumeTarget = inject(XTREAM_SERIES_RESUME_TARGET);
    /**
     * « ▶ Lire » on an actor's sheet (A2b), read once on arrival — from the
     * navigation under way, or the history entry it left: the series plays
     * its quick start (the episode in progress, else the first) once its
     * positions are known. Never for a series the page moves to afterwards.
     */
    private playOnArrival = readPlayOnArrival(
        inject(Router, { optional: true })?.currentNavigation?.()?.extras
            .state ?? window.history.state
    );

    constructor(private readonly page: ArrivalPage) {
        effect(() => {
            const target = this.resumeTarget();
            const selectedItem = page.series();
            const playlistId = page.playlistId();

            if (!target || !selectedItem || !playlistId) {
                return;
            }

            const episode = page.positions.takeResumeEpisode({
                playlistId,
                selectedItem,
                target,
            });
            if (!episode) {
                return;
            }

            untracked(() => page.play(episode));
        });

        effect(() => {
            const selectedItem = page.series();
            const playlistId = page.playlistId();
            const action = page.quickStart();
            if (
                !this.playOnArrival ||
                !selectedItem ||
                !playlistId ||
                !action ||
                action.disabled ||
                !page.positions.isLoaded(
                    playlistId,
                    Number(selectedItem.series_id)
                )
            ) {
                return;
            }
            this.playOnArrival = false;
            clearPlayOnArrival();
            untracked(() => page.play(action.episode));
        });
    }

    /** The request was for the series the page opened on. */
    movedOn(): void {
        this.playOnArrival = false;
    }

    /**
     * Its episode's start still waits for the rows read. Once they are, it
     * goes in the same pass; the read failed, it never does.
     */
    asked(): boolean {
        const { page } = this;
        return (
            !page.positions.answered() &&
            (this.playOnArrival ||
                this.resumeTarget()?.seriesXtreamId ===
                    Number(page.series()?.series_id))
        );
    }
}
