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
import {
    downloadsOnPhone,
    DOWNLOADS_NETWORK_WAIT,
    formatByteAmount,
    formatByteAmountLike,
    injectByteSizeText,
    injectTranslationTick,
    RETRY_WHEN_POSSIBLE,
    type DownloadItem,
    type FormattedAmount,
} from '@iptvnator/services';
import {
    phoneApp,
    spaceNeeded,
    type ElectronDownloadMovePlacement,
} from '@iptvnator/shared/interfaces';
import { SheetPrefetchDirective } from '@iptvnator/ui/components';
import type {
    DownloadItemAction,
    DownloadItemActionType,
} from './download-actions';
import { autoRetryKey, downloadFailureKey } from './download-failure-key';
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

@Component({
    selector: 'app-download-queue',
    imports: [
        MatDividerModule,
        MatIcon,
        MatMenuModule,
        MatTooltip,
        NgTemplateOutlet,
        SheetPrefetchDirective,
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
    /** 4-22: ↑ ↓ and « Télécharger en premier » on each waiting line. */
    readonly canMove = input(false);
    /** « Retrouver… » on a file that left its place (idea 145). */
    readonly canFindFile = input(false);
    readonly findRequested = output<DownloadItem>();
    /**
     * 4-22: put first, these wait for the running download (its id), whose
     * server cannot resume (`DownloadManagerActionsService`).
     */
    readonly waitsBehindActive = input<ReadonlyMap<number, number>>(new Map());
    /** Idea 136: the failed rows tried again on their own, each its time. */
    readonly retryTimes = input<ReadonlyMap<number, number>>(new Map());
    readonly itemAction = output<DownloadItemAction>();
    readonly retryAllRequested = output<readonly DownloadItem[]>();
    readonly openRequested = output<DownloadItem>();
    /** C145 d2: a title rested on, or pressed, before it asks to open. */
    readonly openAhead = output<{ item: DownloadItem; urgent: boolean }>();
    /**
     * A finished file still on the disk: its offline page, like its card in
     * the Library tab.
     */
    readonly offlineRequested = output<DownloadItem>();

    /** No folder, no other player, no recycle bin there. */
    protected readonly onPhone = downloadsOnPhone();
    /** On the phone: « Il attend le Wi-Fi », under each film that waits. */
    protected readonly networkWait = inject(DOWNLOADS_NETWORK_WAIT);
    private readonly sizeText = injectByteSizeText();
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

    /** Idea 136: what « Tout réessayer » takes, in the order shown. */
    readonly failedItems = computed(() =>
        this.historyItems()
            .map(({ item }) => item)
            .filter(({ status }) => status === 'failed')
    );
    readonly canRetryAll = computed(
        () => !this.failedItems().some(({ id }) => this.isPending(id))
    );

    emitAction(type: DownloadItemActionType, item: DownloadItem): void {
        if (!this.isPending(item.id)) {
            this.itemAction.emit({ type, item });
        }
    }

    /**
     * 4-22 (C553 A): the lines that wait — queued or paused —, in the order
     * shown (`compareActive`), the list's filter and search included.
     */
    private readonly waitingIds = computed(() =>
        this.activeItems()
            .filter((row) => this.isWaiting(row))
            .map((row) => row.item.id)
    );

    private readonly running = computed(
        () =>
            this.activeItems().find(
                (row) => row.item.status === 'downloading'
            ) ?? null
    );

    isWaiting(row: DownloadListItemViewModel): boolean {
        return (
            this.canMove() &&
            !this.isMissingFile(row) &&
            (row.item.status === 'queued' || row.item.status === 'paused')
        );
    }

    /** The first waiting line has nothing above it but the running one. */
    isFirstWaiting(row: DownloadListItemViewModel): boolean {
        return this.waitingIds()[0] === row.item.id;
    }

    isLastWaiting(row: DownloadListItemViewModel): boolean {
        const ids = this.waitingIds();
        return ids[ids.length - 1] === row.item.id;
    }

    /** ↑ past the line above; on the first line, « Télécharger en premier ». */
    moveUp(row: DownloadListItemViewModel): void {
        const ids = this.waitingIds();
        const index = ids.indexOf(row.item.id);
        if (index <= 0) {
            this.moveFirst(row);
            return;
        }
        this.emitMove(row.item, {
            position: 'before',
            targetId: ids[index - 1],
        });
    }

    moveDown(row: DownloadListItemViewModel): void {
        const ids = this.waitingIds();
        const index = ids.indexOf(row.item.id);
        if (index === -1 || index === ids.length - 1) return;
        this.emitMove(row.item, {
            position: 'after',
            targetId: ids[index + 1],
        });
    }

    moveFirst(row: DownloadListItemViewModel): void {
        this.emitMove(row.item, { position: 'first' });
    }

    /**
     * Put first, it waits for the running one, whose server cannot resume:
     * that one's title, while it still runs.
     */
    waitsBehindTitle(row: DownloadListItemViewModel): string | null {
        const running = this.running();
        return row.item.status === 'queued' &&
            running !== null &&
            this.waitsBehindActive().get(row.item.id) === running.item.id
            ? running.item.title
            : null;
    }

    /** Idea 132: the free space it waits for, « 5,4 Go ». */
    spaceWaitedFor(item: DownloadItem): string | null {
        const needed = spaceNeeded(item);
        return needed === null ? null : this.sizeText(needed);
    }

    /** On the phone: Android's own page, for as much room as it waits for (6.3). */
    makeRoom(item: DownloadItem): void {
        phoneApp()?.tell('makeRoom', spaceNeeded(item));
    }

    /** Why it failed, and when the app tries again on its own (idea 136). */
    failureText(item: DownloadItem, error: string): string {
        const language = this.language();
        const at = this.retryTimes().get(item.id);
        if (at === undefined) {
            return this.translate.instant(downloadFailureKey(error));
        }
        const reason = this.translate.instant(autoRetryKey(error));
        if (at === RETRY_WHEN_POSSIBLE) {
            return this.translate.instant('DOWNLOADS.AUTO_RETRY.SOON', {
                reason,
            });
        }
        const time = new Intl.DateTimeFormat(language, {
            hour: '2-digit',
            minute: '2-digit',
        }).format(at);
        return this.translate.instant('DOWNLOADS.AUTO_RETRY.AT', {
            reason,
            time,
        });
    }

    private emitMove(
        item: DownloadItem,
        placement: ElectronDownloadMovePlacement
    ): void {
        if (!this.isPending(item.id)) {
            this.itemAction.emit({ type: 'move', item, placement });
        }
    }

    requestOpen(item: DownloadItem): void {
        if (item.contentType === 'catchup') return;
        if (this.isPending(item.id)) return;
        if (this.onDisk(item)) {
            this.offlineRequested.emit(item);
            return;
        }
        this.openRequested.emit(item);
    }

    /** Only for a title that opens its account's sheet. */
    askAhead(item: DownloadItem, urgent: boolean): void {
        if (item.contentType === 'catchup' || this.onDisk(item)) return;
        if (!this.isPending(item.id)) this.openAhead.emit({ item, urgent });
    }

    private onDisk(item: DownloadItem): boolean {
        return (
            item.status === 'completed' && item.fileAvailability !== 'missing'
        );
    }

    /** A replay cut comes from its start again; the phone goes on with its own. */
    protected startsOver(item: DownloadItem): boolean {
        return item.contentType === 'catchup' && !this.onPhone;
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
     * place of IPTVnator's « 1.2 GB / 3.1 GB »; the same 1024 steps. Not
     * started, its size is unknown (`null` in the database): what it holds
     * alone, never « 0 o sur 0 o ».
     */
    sizesText(item: DownloadItem): string {
        const language = this.language();
        const write = ({ value, unit }: FormattedAmount): string => {
            const name = this.translate.instant(
                `DOWNLOADS.THROUGHPUT.UNIT.${unit}`
            );
            return `${value}${NO_BREAK_SPACE}${name}`;
        };
        if (!this.hasKnownTotal(item)) {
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
