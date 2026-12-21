import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
} from '@angular/core';

/** The ring of the validated mock-up Telechargements-B: 46 px, r 19, 4 px. */
export const RING_RADIUS = 19;
export const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export type DownloadRingState =
    'running' | 'paused' | 'queued' | 'done' | 'failed' | 'canceled';

/** The filled arc and the rest, for `stroke-dasharray`. */
export function ringDashArray(percent: number): string {
    const clamped = Number.isFinite(percent)
        ? Math.min(100, Math.max(0, percent))
        : 0;
    const filled = (RING_CIRCUMFERENCE * clamped) / 100;
    return `${filled.toFixed(1)} ${(RING_CIRCUMFERENCE - filled).toFixed(1)}`;
}

/**
 * The progress of one download as a ring with its percentage (mock-up
 * Telechargements-B), in place of IPTVnator's bar, in the old Aurora's colours
 * (`ecrans-ancien/telechargements.md` l. 298-305): blue while it runs, orange
 * in pause, grey in the queue or canceled, a check once done, the error icon
 * on a failure, the figure in the arc's colour. A progress bar for
 * screen readers, like the bar it replaces. An unknown total draws no arc
 * and no spinning: nothing moves without data (no endless animation).
 */
@Component({
    selector: 'app-download-progress-ring',
    templateUrl: './download-progress-ring.component.html',
    styleUrl: './download-progress-ring.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        role: 'progressbar',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        '[attr.aria-valuenow]': 'rounded()',
        '[attr.aria-label]': 'label()',
        '[class]': "'download-ring download-ring--' + state()",
    },
})
export class DownloadProgressRingComponent {
    /** 0 to 100; null when the total is unknown. */
    readonly percent = input.required<number | null>();
    readonly state = input.required<DownloadRingState>();
    readonly label = input.required<string>();

    readonly radius = RING_RADIUS;
    readonly rounded = computed(() => {
        const percent = this.percent();
        return percent === null || !Number.isFinite(percent)
            ? null
            : Math.min(100, Math.max(0, Math.floor(percent)));
    });
    readonly dashArray = computed(() =>
        this.state() === 'done'
            ? ringDashArray(100)
            : ringDashArray(this.rounded() ?? 0)
    );
}
