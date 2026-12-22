import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services';
import { injectTranslationTick } from '@iptvnator/services';
import {
    formatByteAmount,
    formatRemaining,
    type FormattedAmount,
    type FormattedDuration,
} from './throughput-format';

/** What a card reads of `DownloadsService.throughput.line(item)`. */
export interface DownloadRateLine {
    readonly rate: number;
    readonly remainingSeconds: number | null;
}

export type DownloadRateReader = (item: DownloadItem) => DownloadRateLine;

/**
 * The live part of a running download's line (mock-up Telechargements-B):
 * « 8,4 Mo/s · 1,2 Go sur 3,1 Go · reste 3 min 48 », the sizes projected by
 * the card. Its own view, so the second-by-second refresh redraws these few
 * words and not the whole queue. Not a live region: a rate read aloud every
 * second would drown the status, which stays the card's `role="status"`.
 */
@Component({
    selector: 'app-download-rate-line',
    templateUrl: './download-rate-line.component.html',
    styleUrl: './download-rate-line.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TranslatePipe],
})
export class DownloadRateLineComponent {
    readonly item = input.required<DownloadItem>();
    readonly rateOf = input.required<DownloadRateReader>();

    private readonly translate = inject(TranslateService);
    private readonly languageChange = injectTranslationTick();

    private readonly language = computed(() => {
        this.languageChange();
        return this.translate.currentLang || this.translate.defaultLang || 'fr';
    });
    private readonly line = computed(() => this.rateOf()(this.item()));

    readonly rate = computed<FormattedAmount | null>(() => {
        const rate = this.line().rate;
        return rate > 0 ? formatByteAmount(rate, this.language()) : null;
    });
    /** « 3 min 48 »: its translation key and the numbers it takes. */
    readonly remaining = computed<{
        readonly key: string;
        readonly time: FormattedDuration;
    } | null>(() => {
        const seconds = this.line().remainingSeconds;
        if (seconds === null) {
            return null;
        }
        const time = formatRemaining(seconds);
        return { key: REMAINING_KEYS[time.kind], time };
    });
}

const REMAINING_KEYS: Readonly<Record<FormattedDuration['kind'], string>> = {
    hours: 'DOWNLOADS.THROUGHPUT.TIME.HOURS',
    minutes: 'DOWNLOADS.THROUGHPUT.TIME.MINUTES',
    seconds: 'DOWNLOADS.THROUGHPUT.TIME.SECONDS',
};
