import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { type RecordingItem, RecordingsService } from '@iptvnator/services';
import { DownloadSourceMenuHeaderComponent } from './download-source-menu-header.component';
import type {
    RecordingItemAction,
    RecordingItemActionType,
} from './recording-actions';
import {
    compareRecordingsNewestFirst,
    type RecordingManagerViewModel,
    type RecordingRowViewModel,
    type ScheduledRowViewModel,
} from './recording-manager.viewmodel';
import { injectByteSizeText } from './throughput/byte-size-text';

export type RecordingListLine = { readonly key: string } & (
    | { readonly kind: 'recording'; readonly row: RecordingRowViewModel }
    | { readonly kind: 'scheduled'; readonly row: ScheduledRowViewModel }
);

const scheduledLine = (row: ScheduledRowViewModel): RecordingListLine => ({
    key: `scheduled:${row.entry.id}`,
    kind: 'scheduled',
    row,
});

const MISSED_KEYS: Readonly<
    Record<NonNullable<ScheduledRowViewModel['entry']['missedReason']>, string>
> = {
    closed: 'DOWNLOADS.RECORDINGS_LIST.MISSED_CLOSED',
    asleep: 'DOWNLOADS.RECORDINGS_LIST.MISSED_ASLEEP',
    error: 'DOWNLOADS.RECORDINGS_LIST.MISSED_ERROR',
};

/**
 * What is ahead first, soonest first; then the recordings newest first, a
 * missed programme taking its place among them by the time it aired.
 */
export function recordingListLines(
    model: RecordingManagerViewModel
): RecordingListLine[] {
    const { active, attention, library, scheduled } = model;
    const upcoming = scheduled
        .filter((row) => !row.missed)
        .sort((left, right) => left.startMs - right.startMs);
    const missed = scheduled
        .filter((row) => row.missed)
        .sort((left, right) => right.startMs - left.startMs);
    const recordings = [...active, ...attention, ...library].sort(
        compareRecordingsNewestFirst
    );
    const lines = upcoming.map(scheduledLine);
    let next = 0;
    for (const row of recordings) {
        const startedMs = Date.parse(row.item.startedAt);
        while (next < missed.length && missed[next].startMs > startedMs) {
            lines.push(scheduledLine(missed[next++]));
        }
        lines.push({ key: `recording:${row.item.id}`, kind: 'recording', row });
    }
    return [...lines, ...missed.slice(next).map(scheduledLine)];
}

/** The old Aurora's « N min Ns » (`DownloadsPage.tsx:501-505`); '' unknown. */
export function recordingStatsDuration(totalSeconds: number | null): string {
    if (totalSeconds === null || totalSeconds <= 0) {
        return '';
    }
    return `${Math.floor(totalSeconds / 60)} min ${totalSeconds % 60}s`;
}

const STATUS_KEYS: Readonly<Record<RecordingItem['status'], string>> = {
    recording: 'DOWNLOADS.RECORDINGS_LIST.RECORDING',
    completed: 'DOWNLOADS.STATUS.COMPLETED',
    interrupted: 'DOWNLOADS.STATUS.INTERRUPTED',
    failed: 'DOWNLOADS.STATUS.FAILED',
};

/**
 * The bar's « Enregistrements » tab, drawn like the old Aurora's list
 * (`notes/ecrans-ancien/enregistrements.md`, « Une ligne
 * d'enregistrement »): one column, newest first, no section titles nor
 * artwork. A row: the red dot while it records, the channel, « — the
 * programme », the file, « state · N min Ns · size · error », then the
 * buttons in words. IPTVnator's actions stay: stop, play, show in the folder,
 * remove, the detail from the title, the source in « ⋮ ».
 */
@Component({
    selector: 'app-recording-list',
    imports: [
        DatePipe,
        MatIcon,
        MatMenuModule,
        MatTooltip,
        TranslatePipe,
        DownloadSourceMenuHeaderComponent,
    ],
    templateUrl: './recording-list.component.html',
    styleUrl: './recording-list.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordingListComponent {
    readonly model = input.required<RecordingManagerViewModel>();
    readonly pendingIds = input<ReadonlySet<number>>(new Set());
    readonly itemAction = output<RecordingItemAction>();
    readonly openRequested = output<RecordingItem>();

    /** The old list came from the base newest first (`created_at DESC`). */
    readonly lines = computed(() => recordingListLines(this.model()));
    private readonly recordings = inject(RecordingsService);
    /** Scheduled ids being cancelled: their button waits for the answer. */
    private readonly cancelling = signal<ReadonlySet<string>>(new Set());

    private readonly tick = signal(Date.now());
    /** « 64 Mo » in French, not IPTVnator's fixed « 64 MB ». */
    private readonly sizeText = injectByteSizeText();

    constructor() {
        // The running time moves every second, only while one records.
        effect((onCleanup) => {
            if (!this.model().active.length) {
                return;
            }
            untracked(() => this.tick.set(Date.now()));
            const id = window.setInterval(
                () => this.tick.set(Date.now()),
                1000
            );
            onCleanup(() => window.clearInterval(id));
        });
    }

    statusKey(row: RecordingRowViewModel): string {
        return STATUS_KEYS[row.item.status];
    }

    /** While recording, the time since its start; after, its length. */
    durationLabel(row: RecordingRowViewModel): string {
        if (row.item.status !== 'recording') {
            return recordingStatsDuration(row.durationSeconds);
        }
        const started = Date.parse(row.item.startedAt);
        if (!Number.isFinite(started)) {
            return '';
        }
        return recordingStatsDuration(
            Math.floor((this.tick() - started) / 1000)
        );
    }

    isMissing(row: RecordingRowViewModel): boolean {
        return row.attentionReason === 'file-missing';
    }

    /** Finished with its file on the disk: « Lire » and the folder. */
    canPlay(row: RecordingRowViewModel): boolean {
        return row.attentionReason === null && row.item.status !== 'recording';
    }

    /** `.dlRow.completed` at 72 %: every finished row, its file gone or not. */
    isDone(row: RecordingRowViewModel): boolean {
        return (
            row.item.status === 'completed' || row.item.status === 'interrupted'
        );
    }

    formatBytes(bytes: number | undefined): string {
        return this.sizeText(bytes);
    }

    isPending(id: number): boolean {
        return this.pendingIds().has(id);
    }

    emitAction(type: RecordingItemActionType, item: RecordingItem): void {
        if (!this.isPending(item.id)) {
            this.itemAction.emit({ type, item });
        }
    }

    requestOpen(item: RecordingItem): void {
        if (!this.isPending(item.id)) {
            this.openRequested.emit(item);
        }
    }

    missedKey(row: ScheduledRowViewModel): string {
        return MISSED_KEYS[row.entry.missedReason ?? 'error'];
    }

    isCancelling(id: string): boolean {
        return this.cancelling().has(id);
    }

    /** « Annuler » on a scheduled programme, ✕ on a missed one. */
    async requestCancel(id: string): Promise<void> {
        if (this.isCancelling(id)) return;
        this.cancelling.update((ids) => new Set(ids).add(id));
        try {
            await this.recordings.cancelScheduled(id);
        } finally {
            this.cancelling.update((ids) => {
                const rest = new Set(ids);
                rest.delete(id);
                return rest;
            });
        }
    }
}
