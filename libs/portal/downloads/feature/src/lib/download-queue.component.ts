import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services';
import { injectTranslationTick } from '@iptvnator/services';
import type {
    DownloadItemAction,
    DownloadItemActionType,
} from './download-actions';
import type { DownloadListItemViewModel } from './download-manager.viewmodel';
import { DownloadSourceMenuHeaderComponent } from './download-source-menu-header.component';
import {
    DownloadProgressRingComponent,
    type DownloadRingState,
} from './progress-ring/download-progress-ring.component';
import {
    DownloadRateLineComponent,
    type DownloadRateReader,
} from './throughput/download-rate-line.component';
import {
    formatByteAmount,
    formatByteAmountLike,
    type FormattedAmount,
} from './throughput/throughput-format';

type DownloadProgressMode = 'determinate' | 'indeterminate';

/** « 1,2 Go »: the number never parts from its unit. */
const NO_BREAK_SPACE = '\u00a0';

/** The old Aurora's ring on every row (`ecrans-ancien/telechargements.md` l. 298-305). */
const RING_STATES: Readonly<Record<DownloadItem['status'], DownloadRingState>> =
    {
        queued: 'queued',
        downloading: 'running',
        paused: 'paused',
        completed: 'done',
        failed: 'failed',
        canceled: 'canceled',
    };

interface DownloadQueueSection {
    readonly headingId: string;
    readonly headingKey: string;
    readonly items: readonly DownloadListItemViewModel[];
    readonly testId: string;
}

interface DownloadItemWithKnownTotal extends DownloadItem {
    readonly totalBytes: number;
}

/** The old Aurora's state icons (l. 312-313): clock, downloads, pause, check, error, close. */
const STATUS_ICONS: Readonly<Record<DownloadItem['status'], string>> = {
    queued: 'schedule',
    downloading: 'downloading',
    paused: 'pause',
    completed: 'check',
    failed: 'error',
    canceled: 'close',
};

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export function formatDownloadBytes(bytes: number | undefined): string {
    if (!Number.isFinite(bytes) || bytes === undefined || bytes <= 0) {
        return '0 B';
    }

    const unitIndex = Math.max(
        0,
        Math.min(
            Math.floor(Math.log(bytes) / Math.log(1024)),
            BYTE_UNITS.length - 1
        )
    );
    const value = bytes / 1024 ** unitIndex;
    const rounded = Math.round(value * 10) / 10;
    return `${rounded} ${BYTE_UNITS[unitIndex]}`;
}

@Component({
    selector: 'app-download-queue',
    imports: [
        MatDividerModule,
        MatIcon,
        MatMenuModule,
        MatTooltip,
        NgTemplateOutlet,
        TranslatePipe,
        DownloadProgressRingComponent,
        DownloadRateLineComponent,
        DownloadSourceMenuHeaderComponent,
    ],
    templateUrl: './download-queue.component.html',
    styleUrl: './download-queue.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DownloadQueueComponent {
    readonly activeItems =
        input.required<readonly DownloadListItemViewModel[]>();
    /**
     * Failed and canceled rows, and finished ones whose file is gone
     * (`DownloadManagerViewModel.history`); a file on the disk is in « Sur le
     * disque » (C205 b).
     */
    readonly historyItems =
        input.required<readonly DownloadListItemViewModel[]>();
    readonly pendingIds = input<ReadonlySet<number>>(new Set());
    /**
     * The live rate of a running download (`DownloadsService.throughput`);
     * without it the cards keep their sizes alone.
     */
    readonly rateOf = input<DownloadRateReader | null>(null);
    readonly itemAction = output<DownloadItemAction>();
    readonly openRequested = output<DownloadItem>();
    /**
     * A finished file still on the disk: its offline page, like its card in
     * the Library tab.
     */
    readonly offlineRequested = output<DownloadItem>();

    private readonly translate = inject(TranslateService);
    private readonly languageChange = injectTranslationTick();
    private readonly language = computed(() => {
        this.languageChange();
        return this.translate.currentLang || this.translate.defaultLang || 'fr';
    });

    /**
     * The old Aurora's two lists (`ecrans-ancien/telechargements.md`
     * l. 285-288): « En cours (N) » — queued, running and paused, in queue
     * order — then « Historique » — failed, canceled, gone from the disk,
     * then the files on it.
     */
    readonly sections = computed<readonly DownloadQueueSection[]>(() => {
        const sections: DownloadQueueSection[] = [
            {
                headingId: 'downloads-active-heading',
                headingKey: 'DOWNLOADS.LIST.ACTIVE',
                items: this.activeItems(),
                testId: 'downloads-active-section',
            },
            {
                headingId: 'downloads-history-heading',
                headingKey: 'DOWNLOADS.LIST.HISTORY',
                items: this.historyItems(),
                testId: 'downloads-history-section',
            },
        ];
        return sections.filter(({ items }) => items.length > 0);
    });

    emitAction(type: DownloadItemActionType, item: DownloadItem): void {
        if (!this.isPending(item.id)) {
            this.itemAction.emit({ type, item });
        }
    }

    requestOpen(item: DownloadItem): void {
        if (item.contentType === 'catchup') return;
        if (this.isPending(item.id)) return;
        if (
            item.status === 'completed' &&
            item.fileAvailability !== 'missing'
        ) {
            this.offlineRequested.emit(item);
            return;
        }
        this.openRequested.emit(item);
    }

    isPending(id: number): boolean {
        return this.pendingIds().has(id);
    }

    isMissingFile(row: DownloadListItemViewModel): boolean {
        return row.attentionReason === 'file-missing';
    }

    canCancel(row: DownloadListItemViewModel): boolean {
        if (this.isMissingFile(row)) {
            return false;
        }
        const status = row.item.status;
        return (
            status === 'queued' ||
            status === 'downloading' ||
            status === 'paused'
        );
    }

    /** A finished file still on the disk. */
    isFinished(row: DownloadListItemViewModel): boolean {
        return row.item.status === 'completed' && !this.isMissingFile(row);
    }

    /**
     * The red bin of a finished, failed or canceled row (l. 333-334); a
     * paused one keeps it in its menu, a missing file has « Retirer de la
     * liste ».
     */
    canDelete(row: DownloadListItemViewModel): boolean {
        if (this.isMissingFile(row)) {
            return false;
        }
        const status = row.item.status;
        return (
            status === 'completed' ||
            status === 'failed' ||
            status === 'canceled'
        );
    }

    // A file gone from the disk keeps « Terminé » on its state line, like
    // the old Aurora; « Fichier introuvable » sits before its buttons.
    statusIcon(row: DownloadListItemViewModel): string {
        return STATUS_ICONS[row.item.status];
    }

    statusKey(row: DownloadListItemViewModel): string {
        return `DOWNLOADS.STATUS.${row.item.status.toUpperCase()}`;
    }

    statusClass(row: DownloadListItemViewModel): string {
        return row.item.status;
    }

    hasKnownTotal(item: DownloadItem): item is DownloadItemWithKnownTotal {
        return (
            item.totalBytes !== undefined &&
            Number.isFinite(item.totalBytes) &&
            item.totalBytes > 0
        );
    }

    progressMode(item: DownloadItem): DownloadProgressMode | null {
        if (item.status === 'paused') {
            return this.hasKnownTotal(item) ? 'determinate' : null;
        }
        if (item.status === 'queued' || item.status === 'downloading') {
            return this.hasKnownTotal(item) ? 'determinate' : 'indeterminate';
        }
        return null;
    }

    progressValue(item: DownloadItem): number {
        if (!this.hasKnownTotal(item)) {
            return 0;
        }
        const downloaded =
            item.bytesDownloaded !== undefined &&
            Number.isFinite(item.bytesDownloaded)
                ? Math.max(0, item.bytesDownloaded)
                : 0;
        return Math.min(100, (downloaded / item.totalBytes) * 100);
    }

    formatBytes(bytes: number | undefined): string {
        return formatDownloadBytes(bytes);
    }

    /** The ring's colour: every row has one, like the old Aurora's. */
    ringState(item: DownloadItem): DownloadRingState {
        return RING_STATES[item.status];
    }

    /**
     * The ring's value: full once done, the share received while the total
     * is known; null otherwise (no arc, no figure, no spin).
     */
    ringPercent(item: DownloadItem): number | null {
        if (item.status === 'completed') {
            return 100;
        }
        return this.hasKnownTotal(item) ? this.progressValue(item) : null;
    }

    /**
     * « 1,2 Go sur 3,1 Go » (mock-up Telechargements-B) in the language, in
     * place of IPTVnator's « 1.2 GB / 3.1 GB »; the same 1024 steps.
     */
    sizesText(item: DownloadItem): string {
        const language = this.language();
        const write = ({ value, unit }: FormattedAmount): string => {
            const name = this.translate.instant(
                `DOWNLOADS.THROUGHPUT.UNIT.${unit}`
            );
            return `${value}${NO_BREAK_SPACE}${name}`;
        };
        if (item.totalBytes === undefined) {
            return write(formatByteAmount(item.bytesDownloaded, language));
        }
        const total = formatByteAmount(item.totalBytes, language);
        return this.translate.instant('DOWNLOADS.BYTES_OF', {
            done: write(
                formatByteAmountLike(item.bytesDownloaded, total.unit, language)
            ),
            total: write(total),
        });
    }
}
