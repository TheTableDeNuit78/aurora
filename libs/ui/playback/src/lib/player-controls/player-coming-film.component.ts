import {
    ChangeDetectionStrategy,
    Component,
    InjectionToken,
    computed,
    inject,
    input,
    type Signal,
} from '@angular/core';
import type { ComingFilmRest } from '@iptvnator/shared/interfaces';
import { TranslatePipe } from '@ngx-translate/core';
import type { ControlsTimeline } from './controls-timeline';

/**
 * Idea 131: the film plays from the disk while the rest of it downloads. Its
 * host provides this, the way it provides `PLAYER_START_ROUND`: the bar shows
 * what is there already, and a wait past it says what it waits for.
 */
export interface PlayerComingFilm {
    /** `null` for any other playback, and once the film is whole. */
    readonly rest: Signal<ComingFilmRest | null>;
}

export const PLAYER_COMING_FILM = new InjectionToken<PlayerComingFilm>(
    'PLAYER_COMING_FILM'
);

/** Its first bytes are there: opening the film waits for nothing more. */
const START_THERE = 0.03;

/**
 * Under the shared round, which is up while the film waits. What is on the
 * disk comes at once: a wait that lasts is always the download's, wherever
 * the film is — its share counts bytes, the film seconds, so no place on the
 * bar tells them apart.
 */
@Component({
    selector: 'app-player-coming-film',
    template: `
        @if (waitsFor(); as key) {
            <p class="player-coming-film" data-test-id="player-rest-coming">
                {{ key | translate }}
            </p>
        }
    `,
    styleUrl: './player-coming-film.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TranslatePipe],
    host: { role: 'status' },
})
export class PlayerComingFilmComponent {
    readonly timeline = input.required<ControlsTimeline>();
    private readonly film = inject(PLAYER_COMING_FILM, { optional: true });

    readonly waitsFor = computed(() => {
        const rest = this.film?.rest();
        if (!rest) return null;
        const opens = this.timeline().progress() <= 0;
        if (opens && rest.arrived > START_THERE) return null;
        return rest.stopped
            ? 'EMBEDDED_MPV.PLAYER.REST_STOPPED'
            : 'EMBEDDED_MPV.PLAYER.REST_COMING';
    });
}
