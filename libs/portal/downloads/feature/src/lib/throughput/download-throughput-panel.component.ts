import {
    ChangeDetectionStrategy,
    Component,
    computed,
    contentChild,
    inject,
    input,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services';
import {
    formatByteAmount,
    formatMegabits,
    type FormattedAmount,
} from './throughput-format';
import { DownloadSpeedTestComponent } from './download-speed-test.component';
import { ThroughputSparklineComponent } from './throughput-sparkline.component';

/** What the panel reads of `DownloadsService.throughput.snapshot()`. */
export interface ThroughputPanelData {
    readonly rate: number;
    readonly busy: boolean;
    readonly activeCount: number;
    readonly history: readonly number[];
    readonly capacity: number;
    readonly sessionBytes: number;
    readonly record: number;
}

/**
 * A slow rate is told after this many seconds of transfer, not at its start
 * while the connection opens.
 */
export const SLOW_AFTER_POINTS = 10;

/**
 * The live throughput above the downloads (validated mock-up
 * Telechargements-B, « Le transfert vivant »; Hugo, 17 Nov 2026 at 03:37):
 * the rate in MB/s and Mb/s, the curve of the last three minutes, the record
 * and the session total. At rest it folds to one line, the old Aurora having
 * measured its full panel taking 1 221 × 159 px for nothing.
 */
@Component({
    selector: 'app-download-throughput-panel',
    templateUrl: './download-throughput-panel.component.html',
    styleUrl: './download-throughput-panel.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ThroughputSparklineComponent, TranslatePipe],
})
export class DownloadThroughputPanelComponent {
    readonly snapshot = input.required<ThroughputPanelData>();
    /** The projected « Tester le débit », when the page gives one. */
    private readonly speedTest = contentChild(DownloadSpeedTestComponent);

    private readonly translate = inject(TranslateService);
    private readonly languageChange = injectTranslationTick();

    private readonly language = computed(() => {
        this.languageChange();
        return this.translate.currentLang || this.translate.defaultLang || 'fr';
    });

    readonly rate = computed(() =>
        formatByteAmount(this.snapshot().rate, this.language())
    );
    readonly megabits = computed(() =>
        formatMegabits(this.snapshot().rate, this.language())
    );
    readonly record = computed<FormattedAmount | null>(() => {
        const record = this.snapshot().record;
        return record > 0 ? formatByteAmount(record, this.language()) : null;
    });
    readonly session = computed<FormattedAmount | null>(() => {
        const bytes = this.snapshot().sessionBytes;
        return bytes > 0 ? formatByteAmount(bytes, this.language()) : null;
    });
    /** « Session : 0 o » at rest too, like the old Aurora's panel. */
    readonly sessionTotal = computed<FormattedAmount>(() =>
        formatByteAmount(this.snapshot().sessionBytes, this.language())
    );
    /**
     * The full panel while a transfer runs or once a test is asked for;
     * one line otherwise (`.bwPanel.vivant` / `.bwPanel.repos`).
     */
    readonly live = computed(
        () =>
            this.snapshot().busy ||
            (this.speedTest()?.state().kind ?? 'idle') !== 'idle'
    );
    /** The rate as a share of the record, for the slow-rate warning. */
    readonly slowPercent = computed(() => {
        const { rate, record } = this.snapshot();
        return record > 0 ? Math.round((rate / record) * 100) : 0;
    });
    /** Under half the record, once the transfer had time to settle. */
    readonly isSlow = computed(() => {
        const { activeCount, history, record, rate } = this.snapshot();
        return (
            activeCount > 0 &&
            history.length >= SLOW_AFTER_POINTS &&
            record > 0 &&
            rate < record / 2
        );
    });
}
