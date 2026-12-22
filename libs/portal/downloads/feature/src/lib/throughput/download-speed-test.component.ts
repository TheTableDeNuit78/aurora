import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    signal,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    DownloadSpeedTestService,
    formatByteAmount,
    injectTranslationTick,
    judgeSpeedTest,
} from '@iptvnator/services';
import type { ElectronDownloadSpeedTestResult } from '@iptvnator/shared/interfaces';
import { formatMegabits } from './throughput-format';
import { ThroughputSparklineComponent } from './throughput-sparkline.component';

type SpeedTestState =
    | { kind: 'idle' }
    | { kind: 'running' }
    | { kind: 'done'; result: ElectronDownloadSpeedTestResult };

/**
 * The old Aurora's verdict colours (`.testResult strong`): excellent and
 * good in `--ok`, fair in `--warn`, poor in `--danger`.
 */
const VERDICT_TONES: Readonly<Record<string, 'ok' | 'warn' | 'danger'>> = {
    excellent: 'ok',
    good: 'ok',
    fair: 'warn',
    poor: 'danger',
};

/**
 * « Tester le débit » (Hugo, 17 Nov 2026 at 03:37; always shown, no warning
 * line, 11:12): reads the latest finished film or episode of this source for
 * a few seconds and says what the line can play.
 */
@Component({
    selector: 'app-download-speed-test',
    templateUrl: './download-speed-test.component.html',
    styleUrl: './download-speed-test.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIcon, ThroughputSparklineComponent, TranslatePipe],
})
export class DownloadSpeedTestComponent {
    /** The source on screen; '' tests the latest download of any source. */
    readonly playlistId = input('');
    /** The throughput record of real downloads, in bytes per second. */
    readonly record = input(0);
    /** A transfer runs: the panel is full, the button says less. */
    readonly busy = input(false);

    private readonly speedTests = inject(DownloadSpeedTestService);
    private readonly translate = inject(TranslateService);
    private readonly languageChange = injectTranslationTick();
    private readonly language = computed(() => {
        this.languageChange();
        return this.translate.currentLang || this.translate.defaultLang || 'fr';
    });

    readonly state = signal<SpeedTestState>({ kind: 'idle' });
    readonly running = computed(() => this.state().kind === 'running');

    /**
     * « Tester le débit du serveur » on the panel at rest, « Tester le
     * débit » in the full one, « Test en cours… » while it reads.
     */
    readonly buttonKey = computed(() => {
        const kind = this.state().kind;
        if (kind === 'running') return 'DOWNLOADS.THROUGHPUT.TEST.RUNNING';
        return kind === 'idle' && !this.busy()
            ? 'DOWNLOADS.THROUGHPUT.TEST.RUN_SERVER'
            : 'DOWNLOADS.THROUGHPUT.TEST.RUN';
    });

    /** The finished measure, formatted; null before a test or after a failure. */
    readonly measure = computed(() => {
        const state = this.state();
        if (state.kind !== 'done' || !state.result.ok) return null;
        const { bytes, seconds, samples, server } = state.result;
        const bytesPerSec = seconds > 0 ? bytes / seconds : 0;
        const judgement = judgeSpeedTest(bytes, seconds, this.record());
        const amount = formatByteAmount(bytes, this.language());
        return {
            rate: formatByteAmount(bytesPerSec, this.language()),
            megabits: formatMegabits(bytesPerSec, this.language()),
            verdictKey: judgement.verdict.toUpperCase(),
            verdictTone: VERDICT_TONES[judgement.verdict] ?? 'ok',
            limitedNow: judgement.limitedNow,
            amount: `${amount.value} ${this.translate.instant(
                'DOWNLOADS.THROUGHPUT.UNIT.' + amount.unit
            )}`,
            seconds: seconds.toLocaleString(this.language(), {
                maximumFractionDigits: 1,
            }),
            samples,
            server,
        };
    });

    /** Why there is no measure: nothing finished yet, or the read failed. */
    readonly problem = computed(() => {
        const state = this.state();
        return state.kind === 'done' && !state.result.ok
            ? state.result.reason
            : null;
    });

    async run(): Promise<void> {
        if (this.running()) return;
        this.state.set({ kind: 'running' });
        const result = await this.speedTests.run(
            this.playlistId() || undefined
        );
        this.state.set({ kind: 'done', result });
    }
}
