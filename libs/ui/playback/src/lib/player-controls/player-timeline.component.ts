import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    ElementRef,
    afterRenderEffect,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { formatClock } from './controls-end-time';
import { UNKNOWN_TIME_TEXT, formatTime } from './controls-format.utils';
import { type LiveHeldView, liveBarOf } from './controls-live-held';
import { ControlsLiveProgramme } from './controls-live-programme';
import type { ControlsTimeline } from './controls-timeline';
import {
    type ControlsTimelineLabel,
    clampTimelineLabelLeft,
} from './controls-timeline-label';
import {
    segmentFillPercent,
    type TimelineSegmentView,
} from './controls-timeline-segments';
import type { FilmPicture } from './film-picture';
import { PLAYER_COMING_FILM } from './player-coming-film.component';
import { PLAYER_LIVE_PROGRAMME } from './player-live-programme';
import { QuietMoveDirective } from './quiet-move.directive';
import { isTouchPhone } from './touch-phone';

/**
 * The dock's timeline row: current time, the drawn segment track with its
 * knob and label, and the remaining time (or LIVE / `--:--`). On a live
 * channel whose host knows its guide, the programme on air: its start, how
 * far the broadcast is, its end, then LIVE (5-BARRE-PROGRAMME-F5); and how
 * far back one can go in what the player holds (idea 43).
 * Presentation only — scrub state lives in
 * {@link ControlsTimeline}, and the range input's `input`/`change` events
 * go back to the controls component, which owns reveal and seeking.
 */
@Component({
    selector: 'app-player-timeline',
    templateUrl: './player-timeline.component.html',
    styleUrls: [
        './player-timeline.component.scss',
        './player-timeline-phone.scss',
    ],
    imports: [MatTooltip, QuietMoveDirective, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { class: 'player-controls__timeline' },
})
export class PlayerTimelineComponent {
    private readonly host = inject(ElementRef<HTMLElement>).nativeElement;
    readonly timeline = input.required<ControlsTimeline>();
    readonly label = input.required<ControlsTimelineLabel>();
    /** The film at the moment the label points to (idea 36); null hides it. */
    readonly picture = input<FilmPicture | null>(null);
    /** The engine can seek at all; without it the track is not drawn. */
    readonly seekable = input(false);
    /** Seeking is possible right now. */
    readonly canSeek = input(false);
    readonly isLive = input(false);
    /**
     * How far live playback is behind the broadcast (`0:07`), once it is
     * worth « Revenir au direct »; null keeps the LIVE badge (idea 10).
     */
    readonly liveLag = input<string | null>(null);
    /** Live: what the player holds; null where one cannot go back. */
    readonly held = input<LiveHeldView | null>(null);
    /** `−7:03`, or null without a finite duration. */
    readonly remaining = input<string | null>(null);
    /** « fini à 21:32 » (idea 25), the clock already formatted; null hides it. */
    readonly endsAt = input<string | null>(null);
    /**
     * The buttons are hidden. On a phone the row then stands still: written
     * four times a second for nobody, it had the whole page drawn again all
     * through a film (4.49). The PC keeps it up to date: a screen reader
     * finds it there, hidden or not.
     */
    readonly unseen = input(false);
    readonly scrubInput = output<Event>();
    readonly scrubCommit = output<Event>();
    readonly goToLive = output<void>();

    readonly formatTime = formatTime;
    readonly unknownTime = UNKNOWN_TIME_TEXT;
    /**
     * The total: no time of this film is wider. Rounded up, as the time left.
     * Null while the length is unknown.
     */
    readonly widest = computed(() => {
        const duration = this.timeline().duration();
        return duration > 0 ? formatTime(Math.ceil(duration)) : null;
    });

    private readonly translate = inject(TranslateService);
    /** A time of day, never seen: the place « fini à » takes. */
    anyClock(): string {
        return formatClock(0, this.translate.currentLang || 'fr');
    }
    /** The programme on air, on a live channel (C351 c). */
    readonly programme = new ControlsLiveProgramme({
        host: inject(PLAYER_LIVE_PROGRAMME, { optional: true }),
        isLive: this.isLive,
        canSeek: this.canSeek,
        locale: () => this.translate.currentLang,
    });
    /** The live bar, nothing to drag; null leaves the LIVE badge alone. */
    readonly liveBar = computed(() =>
        this.isLive() && !this.canSeek()
            ? liveBarOf(this.programme.view(), this.held())
            : null
    );

    private readonly film = inject(PLAYER_COMING_FILM, { optional: true });
    /** Idea 131: how much of one segment is on the disk; 0 for any other film. */
    arrivedPercent(segment: TimelineSegmentView): number {
        const arrived = this.film?.rest()?.arrived ?? 0;
        return segmentFillPercent(
            segment,
            arrived * this.timeline().duration()
        );
    }

    private readonly bar = viewChild<ElementRef<HTMLElement>>('bar');
    private readonly labelElement =
        viewChild<ElementRef<HTMLElement>>('labelElement');
    private readonly pictureFrame =
        viewChild<ElementRef<HTMLElement>>('pictureFrame');
    /**
     * Bumped when the bar or the player resizes: the label's pixel `left`
     * is stale then, even with its anchor and text unchanged (a paused
     * player, the keyboard holding the slider, a narrowed window).
     */
    private readonly resized = signal(0);

    /** A function of its own: `appQuietMove` is handed it. */
    readonly onBarMove = (event: Event): void =>
        this.label().move(event as PointerEvent);

    constructor() {
        if (isTouchPhone()) {
            const row = inject(ChangeDetectorRef);
            // Runs before the row's own turn: shown again, it is written in
            // the same pass, never a picture late.
            effect(() => (this.unseen() ? row.detach() : row.reattach()));
        }
        effect((onCleanup) => {
            const bar = this.bar()?.nativeElement;
            if (!bar || typeof ResizeObserver === 'undefined') {
                return;
            }
            const observer = new ResizeObserver(() =>
                this.resized.update((count) => count + 1)
            );
            observer.observe(bar);
            const player = this.host.closest('.player-controls-host');
            if (player) {
                observer.observe(player);
            }
            onCleanup(() => observer.disconnect());
        });
        effect(() => {
            const canvas = this.picture()?.canvas;
            const frame = this.pictureFrame()?.nativeElement;
            if (canvas && frame) {
                frame.replaceChildren(canvas);
            }
        });
        // The stylesheet centres the label on its anchor; once laid out, it
        // is moved by its measured width to stay inside the player, which a
        // long programme title would otherwise overflow.
        afterRenderEffect({
            earlyRead: () => {
                const percent = this.label().percent();
                // A new title, time or picture changes the width to clamp,
                // and a resize the room it is clamped into.
                this.label().text();
                this.picture();
                this.resized();
                const label = this.labelElement()?.nativeElement;
                const bar = this.bar()?.nativeElement;
                if (percent === null || !label || !bar) {
                    return null;
                }
                const barRect = bar.getBoundingClientRect();
                if (!(barRect.width > 0)) {
                    return null;
                }
                const player = (
                    this.host.closest('.player-controls-host') ?? bar
                ).getBoundingClientRect();
                return {
                    label,
                    left: clampTimelineLabelLeft(
                        percent,
                        label.offsetWidth,
                        barRect,
                        player
                    ),
                };
            },
            write: (placement) => {
                const value = placement();
                if (value) {
                    value.label.style.left = `${value.left}px`;
                    value.label.style.transform = 'none';
                }
            },
        });
    }
}
