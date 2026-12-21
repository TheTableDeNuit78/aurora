import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
} from '@angular/core';
import {
    buildSparklinePaths,
    SPARKLINE_HEIGHT,
    SPARKLINE_WIDTH,
} from './throughput-sparkline';

let nextSparklineId = 0;

/**
 * The curve of the last three minutes of download throughput (Hugo, 17 Nov
 * 2026 at 03:37: « une barre qui indique comme un graphe de ta connexion »).
 * Static SVG, redrawn once a second while a transfer runs: no animation, no
 * filter, no layout read.
 */
@Component({
    selector: 'app-throughput-sparkline',
    templateUrl: './throughput-sparkline.component.html',
    styleUrl: './throughput-sparkline.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThroughputSparklineComponent {
    /** One value a second, oldest first. */
    readonly points = input.required<readonly number[]>();
    /** What a screen reader says of the curve. */
    readonly label = input.required<string>();
    /** How many points a full curve holds (three minutes). */
    readonly capacity = input.required<number>();
    /**
     * The old Aurora's plain curve (the speed test's detail): the accent at
     * 0.15 under a 1.5 px accent line, in place of the gradients.
     */
    readonly plain = input(false);

    /** Gradient ids are document-wide: one pair per instance. */
    private readonly id = (nextSparklineId += 1);
    readonly areaGradientId = `throughput-area-${this.id}`;
    readonly lineGradientId = `throughput-line-${this.id}`;
    readonly width = SPARKLINE_WIDTH;
    readonly height = SPARKLINE_HEIGHT;

    readonly paths = computed(() =>
        buildSparklinePaths(this.points(), this.capacity())
    );
}
