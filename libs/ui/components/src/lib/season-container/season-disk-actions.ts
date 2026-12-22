import { computed, inject, signal, type Signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
    DownloadFileDeletionService,
    type DownloadItem,
} from '@iptvnator/services';
import type {
    ElectronDownloadFileRemovalMode,
    ElectronDownloadFileSheetKeptReason,
    ElectronDownloadFileSheetResult,
} from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import type {
    DiskRemovalDialogComponent,
    DiskRemovalDialogData,
    DiskRemovalDialogResult,
} from '../detail-ui/disk-removal-dialog.component';
import { SERIES_MENU_ACTION } from '../detail-ui/series-hero.state';
import { dialogSize } from '../dialog-shell/dialog-size';
import { LazyMatDialog } from '../lazy-dialog/lazy-mat-dialog';

/** A selected-season row that says "On disk", as the presenter builds it. */
export interface SeasonDiskRow {
    readonly download: DownloadItem | undefined;
    readonly episode: { readonly season: number };
}

export interface SeasonDiskSources {
    /** The selected season's rows that say "On disk" (none while hidden). */
    readonly rows: Signal<readonly SeasonDiskRow[]>;
    /** The season is being queued: no disk action meanwhile. */
    readonly batchRunning: Signal<boolean>;
}

/** One episode file on the disk, as an action takes it when it starts. */
export interface SeasonDiskEpisode {
    readonly id: number;
    readonly filePath: string;
    readonly season: number;
}

/** What a season action did, every episode's answer summed up. */
export interface SeasonDiskTally {
    /** Off the disk, or back in the queue. */
    readonly done: number;
    /** In the recycle bin, but the queue refused them again. */
    readonly requeueFailed: number;
    /** Still on the disk, untouched. */
    readonly kept: number;
    /** Why the first kept episode stayed; null when none did. */
    readonly firstKeptReason:
        ElectronDownloadFileSheetKeptReason | 'unavailable' | null;
}

/** The re-download, or the removal in the mode the dialog chose. */
export type SeasonDiskKind = 'redownload' | ElectronDownloadFileRemovalMode;

/** What the dialog's lazy chunk exports, as `loadDialog` resolves it. */
export interface DiskRemovalDialogChunk {
    readonly DiskRemovalDialogComponent: typeof DiskRemovalDialogComponent;
}

/**
 * Why a file stayed, every key written out so the i18n usage check sees
 * each of them. The film sheet's table (`vod-disk-actions.service.ts`),
 * plus the call that could not reach the main process.
 */
export const DISK_KEPT_REASON_KEYS: Readonly<
    Record<ElectronDownloadFileSheetKeptReason | 'unavailable', string>
> = {
    'not-found': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_FOUND',
    'not-finished': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_FINISHED',
    busy: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.BUSY',
    'not-media': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_MEDIA',
    'shared-path': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.SHARED_PATH',
    missing: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.MISSING',
    'not-a-file': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_A_FILE',
    'size-unknown': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.SIZE_UNKNOWN',
    'size-changed': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.SIZE_CHANGED',
    'in-use': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.IN_USE',
    timeout: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.TIMEOUT',
    failed: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.FAILED',
    'trash-refused': 'PORTALS.DETAIL.DISK.TRASH_REFUSED',
    unavailable: 'PORTALS.DETAIL.DISK.SEASON_UNAVAILABLE_REASON',
};

/** The summary's first part, by what the action did. */
const SUMMARY_KEYS: Readonly<Record<SeasonDiskKind, string>> = {
    redownload: 'PORTALS.DETAIL.DISK.SEASON_REQUEUED',
    trash: 'PORTALS.DETAIL.DISK.SEASON_TRASHED',
    permanent: 'PORTALS.DETAIL.DISK.SEASON_DELETED',
};

/** As the film's: long enough to read « relance-les depuis Téléchargements ». */
const MESSAGE_MS = 6000;

/** Every episode's answer, summed up for one message. */
export function tallySeasonDisk(
    results: readonly ElectronDownloadFileSheetResult[]
): SeasonDiskTally {
    let done = 0;
    let requeueFailed = 0;
    let kept = 0;
    let firstKeptReason: SeasonDiskTally['firstKeptReason'] = null;
    for (const result of results) {
        if (result.outcome === 'removed' || result.outcome === 'requeued') {
            done += 1;
        } else if (result.outcome === 'requeue-failed') {
            requeueFailed += 1;
        } else {
            kept += 1;
            firstKeptReason ??=
                result.outcome === 'kept' ? result.reason : 'unavailable';
        }
    }
    return { done, requeueFailed, kept, firstKeptReason };
}

/**
 * The deepest folder that holds every file, shown small under the dialog's
 * question (the film's shows its file). The first file when they share no
 * folder at all.
 */
export function commonFolder(paths: readonly string[]): string {
    const first = paths[0] ?? '';
    const separator = first.includes('\\') ? '\\' : '/';
    const folders = paths.map((path) => path.split(/[\\/]/).slice(0, -1));
    let depth = folders[0]?.length ?? 0;
    for (const folder of folders) {
        let same = 0;
        while (same < depth && folder[same] === folders[0][same]) {
            same += 1;
        }
        depth = same;
    }
    if (depth === 0) {
        return first;
    }
    const folder = folders[0].slice(0, depth).join(separator);
    // A drive or the root alone keeps its separator: « D:\ », « / ».
    return folder === '' || /^[A-Za-z]:$/.test(folder)
        ? folder + separator
        : folder;
}

/**
 * Opens the disk removal dialog and waits: a mode, or undefined for a
 * cancel or a dialog that could not load. The film sheet's `askMode` does
 * the same, and can call this one.
 */
export async function askDiskRemovalMode(
    lazyDialog: LazyMatDialog,
    loadDialog: () => Promise<DiskRemovalDialogChunk>,
    data: DiskRemovalDialogData
): Promise<DiskRemovalDialogResult> {
    let dialog: Awaited<ReturnType<LazyMatDialog['resolve']>>;
    let chunk: DiskRemovalDialogChunk;
    try {
        [dialog, chunk] = await Promise.all([
            lazyDialog.resolve(),
            loadDialog(),
        ]);
    } catch (error) {
        console.error('Could not open the disk removal dialog:', error);
        return undefined;
    }
    const dialogRef = dialog.open<
        DiskRemovalDialogComponent,
        DiskRemovalDialogData,
        DiskRemovalDialogResult
    >(chunk.DiskRemovalDialogComponent, { ...dialogSize('md'), data });
    return firstValueFrom(dialogRef.afterClosed(), {
        defaultValue: undefined,
    });
}

/** One episode's call; a throw becomes `unavailable`, never the end of the loop. */
async function settle(
    call: () => Promise<ElectronDownloadFileSheetResult>
): Promise<ElectronDownloadFileSheetResult> {
    try {
        return await call();
    } catch (error) {
        console.error('[SeasonDiskActions] An episode file failed:', error);
        return {
            outcome: 'unavailable',
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

/**
 * « Retélécharger la saison » and « Supprimer la saison du disque » (C262,
 * Hugo, 1 Dec 2026, 03:36-03:41: yes to both on a series sheet — the old one
 * had neither; no to keeping the old file until the new one is done: it goes
 * to the recycle bin, as for a film). The film sheet's two gestures
 * (`VodDiskActionsService`, C118), for every finished episode of the
 * selected season, in the « ⬇ Télécharger ▾ » list of both series sheets
 * (Xtream, Stalker). One action at a time; the episodes one after the
 * other, in their order, an episode that fails never stopping the next;
 * one message at the end.
 *
 * Built by the season's download presenter, in its injection context.
 */
export class SeasonDiskActions {
    private readonly files = inject(DownloadFileDeletionService);
    private readonly lazyDialog = inject(LazyMatDialog);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly pending = signal(false);
    private readonly sources: SeasonDiskSources;

    /** The dynamic import; a field so specs can substitute it. */
    loadDialog: () => Promise<DiskRemovalDialogChunk> = () =>
        import('../detail-ui/disk-removal-dialog.component');

    constructor(sources: SeasonDiskSources) {
        this.sources = sources;
    }

    /** A disk action runs (its dialog open included). */
    readonly running = this.pending.asReadonly();

    /** The selected season's finished episodes whose file is on the disk. */
    readonly episodes = computed<readonly SeasonDiskEpisode[]>(() => {
        // A loop, not `flatMap`: the app compiles with `lib: es2018` (apps/web/tsconfig.json), where arrays have no `flatMap`.
        const onDisk: SeasonDiskEpisode[] = [];
        for (const { download, episode } of this.sources.rows()) {
            if (
                download?.status === 'completed' &&
                download.filePath &&
                Number.isSafeInteger(download.id) &&
                download.id > 0
            ) {
                onDisk.push({
                    id: download.id,
                    filePath: download.filePath,
                    season: episode.season,
                });
            }
        }
        return onDisk;
    });

    /** N of « Retélécharger la saison (N) »; no disk rows at 0. */
    readonly count = computed(() => this.episodes().length);

    /** Runs a disk row; false for a row that is not one of them. */
    async run(actionId: string): Promise<boolean> {
        if (actionId === SERIES_MENU_ACTION.SeasonRedownload) {
            await this.redownload();
            return true;
        }
        if (actionId === SERIES_MENU_ACTION.SeasonRemoveFromDisk) {
            await this.remove();
            return true;
        }
        return false;
    }

    /** Each file to the recycle bin, then its episode queued again. */
    async redownload(): Promise<void> {
        const episodes = this.claim();
        if (!episodes) return;
        try {
            await this.each(episodes, 'redownload', (episode) =>
                this.files.redownloadFile(episode.id)
            );
        } finally {
            this.pending.set(false);
        }
    }

    /** Asked once, then every file to the recycle bin or erased for good. */
    async remove(): Promise<void> {
        const episodes = this.claim();
        if (!episodes) return;
        try {
            const mode = await askDiskRemovalMode(
                this.lazyDialog,
                this.loadDialog,
                {
                    title: this.translate.instant(
                        episodes.length === 1
                            ? 'PORTALS.DETAIL.DISK.SEASON_NAME_ONE'
                            : 'PORTALS.DETAIL.DISK.SEASON_NAME_OTHER',
                        { season: episodes[0].season, count: episodes.length }
                    ),
                    path: commonFolder(
                        episodes.map((episode) => episode.filePath)
                    ),
                }
            );
            if (!mode) return;
            await this.each(episodes, mode, (episode) =>
                this.files.removeFile(episode.id, mode)
            );
        } finally {
            this.pending.set(false);
        }
    }

    /** One sentence for the whole season: done, not requeued, kept and why. */
    message(tally: SeasonDiskTally, kind: SeasonDiskKind): string {
        const parts = [
            this.translate.instant(SUMMARY_KEYS[kind], { count: tally.done }),
        ];
        if (tally.requeueFailed > 0) {
            parts.push(
                this.translate.instant(
                    'PORTALS.DETAIL.DISK.SEASON_REQUEUE_FAILED',
                    { count: tally.requeueFailed }
                )
            );
        }
        if (tally.kept > 0) {
            parts.push(
                this.translate.instant('PORTALS.DETAIL.DISK.SEASON_KEPT', {
                    count: tally.kept,
                    reason: this.translate.instant(
                        DISK_KEPT_REASON_KEYS[
                            tally.firstKeptReason ?? 'unavailable'
                        ]
                    ),
                })
            );
        }
        return parts.join(' · ');
    }

    /**
     * The files of this moment, copied, and the action held — or null when
     * there are none, or another action (or the season's queueing) runs.
     * Taken before the dialog: a season switched meanwhile changes nothing.
     */
    private claim(): readonly SeasonDiskEpisode[] | null {
        const episodes = [...this.episodes()];
        if (
            this.pending() ||
            this.sources.batchRunning() ||
            episodes.length === 0
        ) {
            return null;
        }
        this.pending.set(true);
        return episodes;
    }

    private async each(
        episodes: readonly SeasonDiskEpisode[],
        kind: SeasonDiskKind,
        call: (
            episode: SeasonDiskEpisode
        ) => Promise<ElectronDownloadFileSheetResult>
    ): Promise<void> {
        const results: ElectronDownloadFileSheetResult[] = [];
        // One after the other: each call moves a file and rewrites the
        // downloads list, which parallel calls would race.
        for (const episode of episodes) {
            results.push(await settle(() => call(episode)));
        }
        this.snackBar.open(
            this.message(tallySeasonDisk(results), kind),
            undefined,
            { duration: MESSAGE_MS }
        );
    }
}
