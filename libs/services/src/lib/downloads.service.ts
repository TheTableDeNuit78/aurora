import type { DownloadRecoveryResult } from '@iptvnator/shared/interfaces';
import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import type { DownloadMetadataSnapshot } from '@iptvnator/shared/interfaces';
import type { ElectronBridgeDownloadStartResult } from '@iptvnator/shared/interfaces';
import { playsInApp } from '@iptvnator/shared/interfaces';
import { DownloadListLoadState } from './download-list-load-state';
import { DownloadThroughputTracker } from './download-throughput-tracker';
import { DownloadWaits } from './download-waits';
import { updateDownloadMetadata } from './downloads-metadata-update';
import type { DownloadItem, DownloadStartInput } from './downloads.models';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';
import {
    hasAvailableCompletedFile,
    rowOf,
    sameSettledDownloads,
    type SettledDownload,
} from './settled-downloads';

export type {
    DownloadItem,
    DownloadStartInput,
    DownloadStatus,
} from './downloads.models';
export { RETRY_WHEN_POSSIBLE } from './download-waits';

@Injectable({ providedIn: 'root' })
export class DownloadsService implements OnDestroy {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private unsubscribe?: () => void;
    private readonly downloadListLoadState = new DownloadListLoadState();
    private readonly waits = new DownloadWaits(this);
    /** Idea 136: the failed ones tried again on their own, each its time. */
    readonly retryTimes = this.waits.retryTimes.asReadonly();

    /** Signal for the list of downloads */
    readonly downloads = signal<DownloadItem[]>([]);

    /**
     * The first list read, left as it was: what a service made later needs to
     * tell a download finished since the launch from one finished before it
     * (DEFAUT-COMPTE-PLEIN-TELECHARGEMENT-PUIS-REOUVERT).
     */
    firstList: readonly DownloadItem[] | null = null;

    /**
     * The same list, left as it is while only the bytes move (twice a second
     * for each running download): a page that shows no progress reads this
     * one, or it is worked out again all along a download.
     */
    readonly settledDownloads = computed<readonly SettledDownload[]>(
        () => this.downloads(),
        { equal: sameSettledDownloads }
    );

    /** Whether the download list is currently being loaded */
    readonly isLoadingDownloads = this.downloadListLoadState.isLoading;

    /** Whether the first download list request has completed */
    readonly hasLoadedDownloads = this.downloadListLoadState.hasLoaded;

    /** Whether the latest download list request completed successfully */
    readonly hasAuthoritativeDownloadList =
        this.downloadListLoadState.hasAuthoritativeList;

    /**
     * The rows « Reprendre » was pressed on, until the list read after the
     * answer: the engine looks the provider's name up first, seconds without
     * a network (5-REPRENDRE-TELECHARGEMENT-AU-CLIC-F4).
     */
    private readonly resumingIds = signal<readonly number[]>([]);

    /** Whether the download feature is available (Electron only) */
    readonly isAvailable = computed(() => this.runtime.supportsDownloads);

    /** Active downloads count */
    readonly activeCount = computed(
        () =>
            this.downloads().filter(
                (d) => d.status === 'queued' || d.status === 'downloading'
            ).length
    );

    /** Current download folder */
    readonly downloadFolder = signal<string>('');

    /**
     * Rate, curve, session total and record of the downloads screen, fed by
     * each loaded list (Hugo, 17 Nov 2026 at 03:37: « un graphe de ta
     * connexion […] combien de Mo tu fais par seconde »).
     */
    readonly throughput = new DownloadThroughputTracker();

    constructor() {
        this.init();
    }

    private async init() {
        if (!this.isAvailable()) {
            return;
        }

        // Subscribe BEFORE the initial load, so a transition pinged while
        // that request is pending is coalesced into a trailing refresh
        // instead of being lost with the pre-transition response.
        this.unsubscribe = window.electron.onDownloadsUpdate(() => {
            this.loadDownloads();
        });

        // Load initial download list
        await this.loadDownloads();

        // Load download folder
        await this.loadDownloadFolder();
    }

    ngOnDestroy() {
        this.unsubscribe?.();
        this.throughput.stop();
        this.waits.stop();
    }

    /**
     * Load downloads from the backend. Overlapping callers coalesce behind one
     * serialized trailing refresh.
     */
    async loadDownloads(): Promise<void> {
        if (!this.isAvailable()) return;

        return this.downloadListLoadState.run(async () => {
            try {
                const list = await window.electron.downloadsGetList();
                this.firstList ??= list;
                this.downloads.set(list);
                this.throughput.observe(list);
                this.waits.follow(list);
                this.downloadListLoadState.markSucceeded();
            } catch (error) {
                console.error(
                    '[DownloadsService] Error loading downloads:',
                    error
                );
                this.downloadListLoadState.markFailed();
            }
        });
    }

    /**
     * Load or resolve download folder
     */
    async loadDownloadFolder(): Promise<string> {
        if (!this.isAvailable()) return '';

        // The main process owns folder authorization. It returns either the OS
        // default or a custom folder previously selected through a native
        // dialog, rather than trusting renderer-managed settings.
        try {
            const defaultFolder =
                await window.electron.downloadsGetDefaultFolder();
            this.downloadFolder.set(defaultFolder);
            return defaultFolder;
        } catch (error) {
            console.error(
                '[DownloadsService] Error getting default folder:',
                error
            );
            return '';
        }
    }

    /**
     * Start a new download
     */
    async startDownload(
        data: DownloadStartInput
    ): Promise<ElectronBridgeDownloadStartResult> {
        if (!this.isAvailable()) {
            return { success: false, error: 'Downloads not available' };
        }

        const folder = await this.loadDownloadFolder();
        if (!folder) {
            return { success: false, error: 'No download folder configured' };
        }

        try {
            const result = await window.electron.downloadsStart({
                ...data,
                downloadFolder: folder,
            });
            return result;
        } catch (error) {
            console.error('[DownloadsService] Error starting download:', error);
            return failed(error);
        }
    }

    /**
     * Cancel a download
     */
    async cancelDownload(
        downloadId: number
    ): Promise<{ success: boolean; error?: string }> {
        if (!this.isAvailable()) {
            return { success: false, error: 'Downloads not available' };
        }

        try {
            return await window.electron.downloadsCancel(downloadId);
        } catch (error) {
            console.error(
                '[DownloadsService] Error canceling download:',
                error
            );
            return failed(error);
        }
    }

    /**
     * Pause a queued or active download
     */
    async pauseDownload(
        downloadId: number
    ): Promise<{ success: boolean; error?: string }> {
        if (!this.isAvailable()) {
            return { success: false, error: 'Downloads not available' };
        }

        try {
            return await window.electron.downloadsPause(downloadId);
        } catch (error) {
            console.error('[DownloadsService] Error pausing download:', error);
            return failed(error);
        }
    }

    /**
     * Resume a paused download
     */
    async resumeDownload(
        downloadId: number
    ): Promise<{ success: boolean; error?: string }> {
        if (!this.isAvailable()) {
            return { success: false, error: 'Downloads not available' };
        }

        this.resumingIds.update((ids) => [...ids, downloadId]);
        const result = await this.askResume(downloadId);
        const answered = () =>
            this.resumingIds.update((ids) =>
                ids.filter((id) => id !== downloadId)
            );
        if (result.success) void this.loadDownloads().then(answered);
        else answered();
        return result;
    }

    /**
     * « Reprendre » pressed, its answer on the way: shown as waiting its
     * turn. The row keeps its true status in `downloads`: the guard of an
     * account's places pauses every queued row while a film plays.
     */
    isResuming(downloadId: number): boolean {
        // THROWAWAY: on, the button waits for the engine, as before 519b83ddd4.
        const ids = this.resumingIds();
        return (
            !(globalThis as { __f5sansClic?: boolean }).__f5sansClic &&
            ids.includes(downloadId)
        );
    }

    private async askResume(
        downloadId: number
    ): Promise<{ success: boolean; error?: string }> {
        const folder = await this.loadDownloadFolder();
        if (!folder) {
            return { success: false, error: 'No download folder configured' };
        }

        try {
            return await window.electron.downloadsResume(downloadId, folder);
        } catch (error) {
            console.error('[DownloadsService] Error resuming download:', error);
            return failed(error);
        }
    }

    /**
     * Retry a failed download
     */
    async retryDownload(
        downloadId: number
    ): Promise<{ success: boolean; error?: string }> {
        if (!this.isAvailable()) {
            return { success: false, error: 'Downloads not available' };
        }

        const folder = await this.loadDownloadFolder();
        if (!folder) {
            return { success: false, error: 'No download folder configured' };
        }

        try {
            return await window.electron.downloadsRetry(downloadId, folder);
        } catch (error) {
            console.error('[DownloadsService] Error retrying download:', error);
            return failed(error);
        }
    }

    /**
     * Re-download a completed item whose finalized file is unavailable.
     */
    async redownloadMissing(
        downloadId: number
    ): Promise<{ success: boolean; recovered?: boolean; error?: string }> {
        if (!this.isAvailable()) {
            return { success: false, error: 'Downloads not available' };
        }

        try {
            return await window.electron.downloadsRedownloadMissing(downloadId);
        } catch (error) {
            console.error(
                '[DownloadsService] Error re-downloading missing file:',
                error
            );
            return failed(error);
        }
    }

    /**
     * Remove a download from the list
     */
    async removeDownload(downloadId: number): Promise<DownloadRecoveryResult> {
        if (!this.isAvailable()) {
            return { success: false, error: 'Downloads not available' };
        }

        try {
            return await window.electron.downloadsRemove(downloadId);
        } catch (error) {
            console.error('[DownloadsService] Error removing download:', error);
            return failed(error);
        }
    }

    /** Update the offline metadata snapshot for a managed download. */
    async updateMetadata(
        id: number,
        snapshot: DownloadMetadataSnapshot
    ): Promise<{ success: boolean; error?: string }> {
        return updateDownloadMetadata(this, id, snapshot);
    }

    /**
     * Play a downloaded file
     */
    async playDownload(
        filePath: string
    ): Promise<{ success: boolean; error?: string }> {
        if (!this.isAvailable()) {
            return { success: false, error: 'Downloads not available' };
        }

        try {
            return await window.electron.downloadsPlayFile(filePath);
        } catch (error) {
            console.error('[DownloadsService] Error playing file:', error);
            return failed(error);
        }
    }

    /**
     * Idea 130: the address the app's own player reads a downloaded film at;
     * without one, the reason (`File not found`), or a format left to the
     * system's player.
     */
    async openDownloadHere(
        filePath: string
    ): Promise<{ success: boolean; error?: string; url?: string }> {
        const open = window.electron?.downloadsOpenFileHere;
        if (!open || !playsInApp(filePath)) {
            return { success: false, error: 'Not played here' };
        }
        try {
            return await open(filePath);
        } catch (error) {
            console.error('[DownloadsService] Error opening file:', error);
            return failed(error);
        }
    }

    /**
     * Reveal file in system file manager
     */
    async revealFile(
        filePath: string
    ): Promise<{ success: boolean; error?: string }> {
        if (!this.isAvailable()) {
            return { success: false, error: 'Downloads not available' };
        }

        try {
            return await window.electron.downloadsRevealFile(filePath);
        } catch (error) {
            console.error('[DownloadsService] Error revealing file:', error);
            return failed(error);
        }
    }

    /**
     * Select a new download folder. The native dialog opens on `defaultPath`
     * when the main finds that folder on this PC (a restored backup's folder),
     * else on the system Downloads folder; the folder picked in the dialog
     * (`defaultPath` too, but only once picked there) is authorized, stored
     * and returned — `null` (the folder unchanged) when cancelled, on error
     * or without downloads (the web version).
     */
    async selectFolder(defaultPath?: string): Promise<string | null> {
        if (!this.isAvailable()) {
            return null;
        }

        try {
            const folder =
                await window.electron.downloadsSelectFolder(defaultPath);
            if (folder) {
                this.downloadFolder.set(folder);
            }
            return folder;
        } catch (error) {
            console.error('[DownloadsService] Error selecting folder:', error);
            return null;
        }
    }

    /**
     * Clear completed/failed downloads
     */
    async clearCompleted(playlistId?: string): Promise<DownloadRecoveryResult> {
        if (!this.isAvailable()) {
            return { success: false };
        }

        try {
            return await window.electron.downloadsClearCompleted(playlistId);
        } catch (error) {
            console.error(
                '[DownloadsService] Error clearing completed:',
                error
            );
            return { success: false };
        }
    }

    /**
     * Get download progress as percentage
     */
    getProgressPercent(item: DownloadItem): number {
        if (!item.totalBytes || item.totalBytes === 0) {
            return 0;
        }
        return Math.round(
            ((item.bytesDownloaded || 0) / item.totalBytes) * 100
        );
    }

    /**
     * Get download item by xtreamId and playlistId
     */
    getDownloadByContent(
        xtreamId: number,
        playlistId: string,
        contentType: 'vod' | 'episode'
    ): DownloadItem | undefined {
        return rowOf(this.downloads(), xtreamId, playlistId, contentType);
    }

    /**
     * Check if content is downloaded (completed status): the progress of
     * another download changes nothing to it (`settledDownloads`)
     */
    isDownloaded(
        xtreamId: number,
        playlistId: string,
        contentType: 'vod' | 'episode'
    ): boolean {
        return hasAvailableCompletedFile(
            rowOf(this.settledDownloads(), xtreamId, playlistId, contentType)
        );
    }

    /**
     * Check if content is currently downloading, queued, or paused
     */
    isDownloading(
        xtreamId: number,
        playlistId: string,
        contentType: 'vod' | 'episode'
    ): boolean {
        const download = this.getDownloadByContent(
            xtreamId,
            playlistId,
            contentType
        );
        return (
            download?.status === 'downloading' ||
            download?.status === 'queued' ||
            download?.status === 'paused'
        );
    }

    /**
     * Check if content has a paused download, not being resumed
     */
    isPaused(
        xtreamId: number,
        playlistId: string,
        contentType: 'vod' | 'episode'
    ): boolean {
        const download = this.getDownloadByContent(
            xtreamId,
            playlistId,
            contentType
        );
        return download?.status === 'paused' && !this.isResuming(download.id);
    }

    /**
     * Resume the paused download that belongs to a content item
     */
    async resumeDownloadByContent(
        xtreamId: number,
        playlistId: string,
        contentType: 'vod' | 'episode'
    ): Promise<{ success: boolean; error?: string }> {
        const download = this.getDownloadByContent(
            xtreamId,
            playlistId,
            contentType
        );
        if (!download || download.status !== 'paused') {
            return { success: false, error: 'No paused download found' };
        }
        return this.resumeDownload(download.id);
    }

    /**
     * Get the file path for a downloaded content item
     */
    getDownloadedFilePath(
        xtreamId: number,
        playlistId: string,
        contentType: 'vod' | 'episode'
    ): string | undefined {
        const download = this.getDownloadByContent(
            xtreamId,
            playlistId,
            contentType
        );
        if (hasAvailableCompletedFile(download)) {
            return download.filePath;
        }
        return undefined;
    }
}

/** The main process could not answer. */
function failed(error: unknown): { success: false; error: string } {
    return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
    };
}
