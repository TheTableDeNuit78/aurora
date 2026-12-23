import { Signal, computed, effect, signal } from '@angular/core';
import { formatClock } from './controls-end-time';
import type {
    PlayerLiveProgramme,
    PlayerLiveProgrammeHost,
} from './player-live-programme';

export interface ControlsLiveProgrammeDeps {
    readonly host: PlayerLiveProgrammeHost | null;
    readonly isLive: Signal<boolean>;
    /** The live stream can be jumped in: its own bar stays. */
    readonly canSeek: Signal<boolean>;
    /** The app language, for the clock's format. */
    readonly locale: () => string | null | undefined;
}

/** What the timeline draws on a live channel, display-ready. */
export interface LiveProgrammeView {
    readonly title: string;
    /** « 20:55 » */
    readonly start: string;
    /** « 22:40 » */
    readonly stop: string;
    /** How far the broadcast is in the programme, 0 to 100. */
    readonly percent: number;
    /** How long the programme lasts. */
    readonly seconds: number;
}

/** The bar moves by less than a pixel in that time (an hour on 1,000 px). */
export const LIVE_PROGRAMME_TICK_MS = 5000;

/**
 * The programme on air as the live timeline shows it, followed by a clock
 * that runs only while there is one to follow. An injection context.
 */
export class ControlsLiveProgramme {
    private readonly now = signal(Date.now());
    private readonly onAir = computed<PlayerLiveProgramme | null>(() =>
        this.deps.isLive() && !this.deps.canSeek()
            ? (this.deps.host?.onAir() ?? null)
            : null
    );

    readonly view = computed<LiveProgrammeView | null>(() => {
        const onAir = this.onAir();
        if (!onAir) return null;
        const { title, startMs, stopMs } = onAir;
        const locale = this.deps.locale() || 'fr';
        // Between the programme's end and the host's next look at its guide,
        // the bar stays full, as the guide's own does.
        const elapsed = Math.min(
            Math.max(0, this.now() - startMs),
            stopMs - startMs
        );
        return {
            title,
            start: formatClock(startMs, locale),
            stop: formatClock(stopMs, locale),
            percent: (elapsed / (stopMs - startMs)) * 100,
            seconds: (stopMs - startMs) / 1000,
        };
    });

    constructor(private readonly deps: ControlsLiveProgrammeDeps) {
        effect((onCleanup) => {
            if (!this.onAir()) return;
            const tick = () => this.now.set(Date.now());
            tick();
            const timer = setInterval(tick, LIVE_PROGRAMME_TICK_MS);
            onCleanup(() => clearInterval(timer));
        });
    }
}
