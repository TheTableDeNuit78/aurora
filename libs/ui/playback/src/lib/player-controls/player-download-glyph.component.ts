import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import type { PlayerDownloadState } from './player-download';

/** 2πr of the ring in its 36×36 box, as the sheet's own ring. */
const ROUND = 2 * Math.PI * 15.5;
/** The arc that turns while the size is not known. */
const UNKNOWN_SHARE = 0.25;

const ICONS: Readonly<Record<PlayerDownloadState, string>> = {
    none: 'download',
    paused: 'download',
    waiting: 'schedule',
    coming: 'download',
    done: 'download_done',
};

/**
 * Idea 146: what the bar's « Télécharger » shows — the arrow, the clock while
 * it waits, the ring filling as it comes, the double tick once it is there.
 */
@Component({
    selector: 'app-player-download-glyph',
    template: `
        @if (state() === 'coming') {
            <svg
                class="player-download__ring"
                [class.player-download__ring--unknown]="percent() === null"
                viewBox="0 0 36 36"
                aria-hidden="true"
            >
                <circle
                    class="player-download__track"
                    cx="18"
                    cy="18"
                    r="15.5"
                />
                <circle
                    class="player-download__value"
                    cx="18"
                    cy="18"
                    r="15.5"
                    [style.stroke-dasharray]="round"
                    [style.stroke-dashoffset]="left()"
                />
            </svg>
        }
        <mat-icon [svgIcon]="icon()" />
    `,
    styleUrl: './player-download-glyph.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIconModule],
    host: { '[class.player-download--coming]': "state() === 'coming'" },
})
export class PlayerDownloadGlyphComponent {
    readonly state = input.required<PlayerDownloadState>();
    readonly percent = input<number | null>(null);
    readonly round = ROUND;
    readonly icon = computed(() => ICONS[this.state()]);
    /** What is left of the ring to draw. */
    readonly left = computed(() => {
        const percent = this.percent();
        const share = percent === null ? UNKNOWN_SHARE : percent / 100;
        return ROUND * (1 - Math.min(1, Math.max(0, share)));
    });
}
