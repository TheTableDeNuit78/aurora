import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { TvCastService } from '@iptvnator/services';

/** « 4:05 », « 1:02:09 »: a position on the TV, as a player writes it. */
export function castClock(seconds: number | null | undefined): string {
    const total = Math.max(0, Math.floor(seconds ?? 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = String(total % 60).padStart(2, '0');
    return hours > 0
        ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}`
        : `${minutes}:${rest}`;
}

/**
 * The TV's remote in the app (C228 d): while a film or a run of episodes
 * plays on the TV, what plays, where, and its buttons — pause, −10 s, +30 s,
 * the next episode, stop. When several TVs answered « Sur la télé », it asks
 * which one first. Nothing here reaches the TV without a click (Hugo, 30 Nov
 * 2026 at 18:28: « n'envoie pas auto des trucs a la tele »). Mounted
 * `@defer (on idle)` in the desktop app only, so the launch does not carry it.
 */
@Component({
    selector: 'app-tv-cast-bar',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIcon, MatIconButton, TranslatePipe],
    templateUrl: './tv-cast-bar.component.html',
    styleUrl: './tv-cast-bar.component.scss',
})
export class TvCastBarComponent {
    readonly tvCast = inject(TvCastService);

    /** The bar, unless a choice of TV is asked first. */
    readonly playing = computed(() =>
        !this.tvCast.choices() && this.tvCast.active()
            ? this.tvCast.status()
            : null
    );
    readonly paused = computed(() => this.playing()?.state === 'paused');
    /** Connecting or loading: the time is not known yet. */
    readonly waitingLabel = computed(() => {
        const state = this.playing()?.state;
        if (state === 'connecting') return 'CAST.BAR.CONNECTING';
        if (state === 'loading' || state === 'buffering') {
            return 'CAST.BAR.LOADING';
        }
        return null;
    });
    readonly time = computed(() => {
        const status = this.playing();
        if (!status) return '';
        const position = castClock(status.positionSeconds);
        return status.durationSeconds
            ? `${position} / ${castClock(status.durationSeconds)}`
            : position;
    });
    readonly hasNext = computed(() => {
        const status = this.playing();
        return !!status && status.index + 1 < status.count;
    });

    togglePause(): void {
        this.tvCast.control({ type: this.paused() ? 'play' : 'pause' });
    }

    seekBy(seconds: number): void {
        this.tvCast.control({ type: 'seek-by', seconds });
    }

    next(): void {
        this.tvCast.control({ type: 'next' });
    }

    stop(): void {
        this.tvCast.control({ type: 'stop' });
    }
}
