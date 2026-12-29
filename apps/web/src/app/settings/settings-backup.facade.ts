import { historyProfileUsed } from '../services/history-consent';
import { loadHistoryRuntime } from '../services/history-sync.providers';
import { favoritesProfileUsed } from '../services/favorites-consent';
import { loadFavoritesRuntime } from '../services/favorites-sync.providers';
import { activityEnabled } from '../services/activity-consent';
import { loadActivityRuntime } from '../services/activity-sync.providers';
import {
    afterNextRender,
    computed,
    DestroyRef,
    EnvironmentInjector,
    inject,
    Injectable,
    Injector,
    signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, take } from 'rxjs';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { selectPlaylistsLoadingFlag } from '@iptvnator/m3u-state';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    PlaylistBackupImportSummary,
    PlaylistBackupService,
} from '@iptvnator/services/playlist-backup';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { downloadFolderToOffer } from './backup-download-folder';
import { openRestoredSource, restoreBackupText } from './backup-file-import';
import { SettingsSnackbarService } from './settings-snackbar.service';

@Injectable()
export class SettingsBackupFacade {
    private readonly environment = inject(EnvironmentInjector);
    private readonly playlistBackupService = inject(PlaylistBackupService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settingsSnackbar = inject(SettingsSnackbarService);
    private readonly store = inject(Store);
    private readonly translate = inject(TranslateService);
    private readonly injector = inject(Injector);
    private readonly destroyRef = inject(DestroyRef);

    readonly isExportingData = signal(false);
    /**
     * Neither Android app writes a file yet: the export would say « done »
     * with no file. Both are known before the page starts.
     */
    readonly supportsExport =
        !phoneApp() && !document.documentElement.classList.contains('tv-shell');
    readonly isImportingData = signal(false);
    private readonly isChoosingFile = signal(false);
    /**
     * 3R-SAUVEGARDE-DOSSIER-CHOISIR: the folder dialog is open. It counts in
     * isBusy: the dialog has no parent window, and a restore started meanwhile
     * would see its offer erased by this dialog's answer.
     */
    readonly isChoosingDownloadFolder = signal(false);
    readonly isBusy = computed(
        () =>
            this.isExportingData() ||
            this.isImportingData() ||
            this.isChoosingFile() ||
            this.isChoosingDownloadFolder()
    );
    readonly importSummary = signal<PlaylistBackupImportSummary | null>(null);
    readonly importFailed = signal(false);
    /**
     * 3R-SAUVEGARDE-DOSSIER-CHOISIR: the download folder of the backup just
     * restored, when it is on this PC and not the current one — downloads go
     * there only once Hugo validates it in the native dialog.
     */
    readonly downloadFolderOffer = signal<string | null>(null);
    /** The folder the native dialog returned for that offer. */
    readonly downloadFolderChosen = signal<string | null>(null);
    /** Numbers the file restores: only the last one's offer shows. */
    private restoreNumber = 0;

    async exportData(waitForUiFeedbackFrame: () => Promise<void>) {
        if (!this.supportsExport || this.isBusy()) {
            return;
        }

        this.isExportingData.set(true);
        try {
            await waitForUiFeedbackFrame();
            const backup = await this.playlistBackupService.exportBackup(
                async (sourceId, local) =>
                    activityEnabled()
                        ? (
                              await loadActivityRuntime(this.environment)
                          ).exportPositions(sourceId, local)
                        : local,
                async (playlist, entry) => {
                    const favorites = favoritesProfileUsed()
                        ? await (
                              await loadFavoritesRuntime(this.environment)
                          ).exportFavorites(playlist, entry)
                        : entry;
                    return historyProfileUsed()
                        ? (
                              await loadHistoryRuntime(this.environment)
                          ).exportHistory(playlist, favorites)
                        : favorites;
                }
            );

            if (this.runtime.supportsDesktopFileSave && window.electron) {
                const savePath = await window.electron.saveFileDialog(
                    backup.defaultFileName,
                    [
                        {
                            name: 'JSON',
                            extensions: ['json'],
                        },
                    ]
                );

                if (!savePath) {
                    return;
                }

                await window.electron.writeFile(savePath, backup.json);
            } else {
                this.downloadBackupInBrowser(
                    backup.defaultFileName,
                    backup.json
                );
            }

            this.settingsSnackbar.open(
                this.translate.instant('SETTINGS.BACKUP_EXPORTED')
            );
        } catch {
            this.settingsSnackbar.error(
                this.translate.instant('SETTINGS.BACKUP_EXPORT_FAILED'),
                this.translate.instant('CLOSE')
            );
        } finally {
            this.isExportingData.set(false);
        }
    }

    importData(onImported: () => void): void {
        if (this.isBusy()) return;
        this.isChoosingFile.set(true);
        const input = document.createElement('input');
        const returnFocus =
            document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
        input.type = 'file';
        input.accept = '.json,application/json';
        input.addEventListener(
            'cancel',
            () => {
                this.isChoosingFile.set(false);
                this.restoreFocus(returnFocus);
            },
            { once: true }
        );

        input.addEventListener('change', async (event: Event) => {
            const target = event.target as HTMLInputElement;
            const file = target.files?.[0];

            this.isChoosingFile.set(false);
            if (!file) {
                this.restoreFocus(returnFocus);
                return;
            }
            if (this.isImportingData()) return;
            this.isImportingData.set(true);
            this.importSummary.set(null);
            this.importFailed.set(false);
            this.downloadFolderOffer.set(null);
            this.downloadFolderChosen.set(null);
            const restore = ++this.restoreNumber;

            try {
                // The same restore as a backup dropped on the workspace.
                const json = await file.text();
                const { freshInstall, summary } = await restoreBackupText(
                    this.injector,
                    json
                );

                onImported();
                this.importSummary.set(summary);
                // The folder check (its probe bounded to 1 s) runs after:
                // the summary never waits for it.
                void this.offerDownloadFolder(json, restore);
                // Every account deleted, then the backup: its Xtream account
                // opens at once on the PC, so its catalog imports with the
                // restore; elsewhere this summary stays.
                if (freshInstall && summary.imported + summary.merged > 0)
                    void openRestoredSource(this.injector, {
                        onlyToPrepare: true,
                    });
            } catch {
                this.importFailed.set(true);
            } finally {
                this.isImportingData.set(false);
                this.restoreFocus(returnFocus);
            }
        });

        try {
            input.click();
        } catch {
            this.isChoosingFile.set(false);
            this.importFailed.set(true);
        }
    }

    /**
     * « Choose this folder »: the native dialog opens on the offered folder
     * (on Downloads if it has vanished since); the folder it returns,
     * authorized by the main, becomes the one shown. A cancelled dialog (or a
     * failure: `null`, or a rejection) keeps the offer, and the focus goes back
     * to the button if it fell on the page. Nothing opens while another backup
     * task runs (isBusy), like the disabled button.
     */
    async chooseOfferedDownloadFolder(): Promise<void> {
        const offer = this.downloadFolderOffer();
        if (offer === null || this.isBusy()) return;
        const returnFocus =
            document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
        this.isChoosingDownloadFolder.set(true);
        try {
            // Asked at the click only: Settings opens without it.
            const chosen = await this.injector
                .get(DownloadsService)
                .selectFolder(offer);
            if (chosen) {
                this.downloadFolderOffer.set(null);
                this.downloadFolderChosen.set(chosen);
            }
        } catch {
            // A failing dialog keeps the offer, like a cancelled one.
        } finally {
            // Same turn as downloadFolderChosen: « Import » is enabled again
            // when the section moves the focus to it.
            this.isChoosingDownloadFolder.set(false);
            // Settings closed while the (non-modal) dialog was open: nothing
            // to give back, and afterNextRender would throw on its injector.
            if (!this.destroyRef.destroyed) {
                afterNextRender(
                    () => {
                        // A dialog closed without a choice: the focus goes
                        // back to the button, unless it moved elsewhere (or
                        // the button left, chosen:
                        // SettingsBackupSectionComponent focuses « Import »).
                        if (
                            returnFocus?.isConnected &&
                            document.activeElement === document.body
                        ) {
                            returnFocus.focus();
                        }
                    },
                    { injector: this.injector }
                );
            }
        }
    }

    private async offerDownloadFolder(
        json: string,
        restore: number
    ): Promise<void> {
        const folder = await downloadFolderToOffer(json, window.electron);
        // A later restore cleared this one's offer: its answer is dropped.
        if (restore === this.restoreNumber) {
            this.downloadFolderOffer.set(folder);
        }
    }

    private restoreFocus(target: HTMLElement | null): void {
        this.store
            .select(selectPlaylistsLoadingFlag)
            .pipe(filter(Boolean), take(1), takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                // Reloading the library hides the router outlet until sources are
                // ready. The trigger must be visible in the completed render.
                afterNextRender(
                    () => {
                        if (
                            target?.isConnected &&
                            document.activeElement === document.body
                        ) {
                            target.focus();
                        }
                    },
                    { injector: this.injector }
                );
            });
    }

    private downloadBackupInBrowser(
        defaultFileName: string,
        json: string
    ): void {
        const blob = new Blob([json], {
            type: 'application/json',
        });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = defaultFileName;
        link.click();
        window.URL.revokeObjectURL(url);
    }
}
