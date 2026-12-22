import { inject, Injectable, Injector, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DialogService } from '@iptvnator/ui/components';
import {
    DataService,
    DatabaseService,
    type DbOperationEvent,
    isDbAbortError,
    resetHostConnectivityGuard,
    SourceActivityService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import { XtreamDailyRefreshService } from '@iptvnator/services/xtream-daily-refresh';
import { PlaylistActions } from '@iptvnator/m3u-state';
import {
    PlaylistMeta,
    getXtreamContentRoute,
    normalizeXtreamContentTypes,
    XTREAM_CONTENT_TYPES,
    type XtreamBackupRecentlyViewedItem,
    type XtreamContentType,
    type XtreamPendingRestoreState,
} from '@iptvnator/shared/interfaces';

/**
 * How long the refusal of a short list stays, with its « Appliquer quand
 * même » (C221 c): longer than a message alone, to read it and decide.
 */
const SHRUNK_WITH_ACTION_MS = 15_000;
import {
    measureRendererPerformancePhase,
    RENDERER_PERFORMANCE_PHASE,
} from '@iptvnator/shared/logging';

/** Identifies one confirmed run, so a reporter can scope its own state to it. */
export interface XtreamRefreshRun {
    readonly playlistId: string;
    readonly operationId: string;
    /**
     * `update`: the catalog updated in place, nothing emptied (C216 a);
     * `reimport`: deleted then imported again on the account's route.
     */
    readonly mode: 'update' | 'reimport';
}

/**
 * How an entry point shows that the refresh is working. The flow itself owns no
 * busy state: the header action renders one global preparation overlay while
 * the sources page renders a per-row indicator, and those cannot be unified
 * without changing what either page looks like.
 */
export interface XtreamRefreshProgressReporter {
    /**
     * Re-checked after the user confirms. The dialog is asynchronous, so the
     * playlist may have picked up another operation (or this very refresh) in
     * the meantime.
     */
    isBusy(playlistId: string): boolean;

    /** Marks the run busy. Runs synchronously, before anything is awaited. */
    begin(run: XtreamRefreshRun): void;

    /** Progress from the delete worker. */
    report(run: XtreamRefreshRun, event: DbOperationEvent): void;

    /** Clears the busy state. Always runs, including after an abort. */
    end(run: XtreamRefreshRun): void;

    /**
     * Optional pause between `begin()` and the destructive work, for a reporter
     * whose indicator needs a paint opportunity — a small cached playlist can
     * otherwise finish deleting before its progress UI ever appears.
     */
    waitForVisibleProgress?(): Promise<void>;
}

/**
 * The destructive Xtream refresh: drop the cached catalog, park the user data
 * that must survive it, and navigate so the portal route re-imports everything.
 *
 * This lives on its own because it has two entry points — the shared playlist
 * refresh action and the Workspace sources page — that differ only in how they
 * report progress. They used to be two near-identical implementations, and a
 * connectivity-guard fix applied to one of them looked applied to both (#1421).
 */
@Injectable({ providedIn: 'root' })
export class XtreamRefreshFlowService {
    private readonly router = inject(Router);
    private readonly store = inject(Store);
    private readonly translate = inject(TranslateService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly dialogService = inject(DialogService);
    private readonly databaseService = inject(DatabaseService);
    private readonly dataService = inject(DataService);
    private readonly injector = inject(Injector);
    private readonly pendingRestoreService = inject(
        XtreamPendingRestoreService
    );
    private readonly activity = inject(SourceActivityService);
    private readonly dailyRefresh = inject(XtreamDailyRefreshService);

    /**
     * Playlists with a destructive run in flight, across every entry point.
     *
     * A reporter only ever knows its own: the header action tracks one global
     * flag, the sources row tracks its own id set, and neither disables the
     * other's button. Both can therefore be confirmed for the same playlist
     * inside the delete window, and the second run would collect an
     * already-emptied catalog and park it over the first run's snapshot —
     * losing favorites, history, hidden categories and playback positions on
     * re-import. This service is the only place that sees both.
     */
    private readonly activeRefreshPlaylistIds = signal<ReadonlySet<string>>(
        new Set()
    );

    /**
     * Whether a destructive run is in flight for the playlist. Opening the
     * playlist meanwhile would start its import against a half-deleted
     * catalog, before the user data to restore has been parked.
     */
    isRunning(playlistId: string): boolean {
        return this.activeRefreshPlaylistIds().has(playlistId);
    }

    private setRunning(playlistId: string, running: boolean): void {
        this.activeRefreshPlaylistIds.update((current) => {
            const next = new Set(current);
            if (running) {
                next.add(playlistId);
            } else {
                next.delete(playlistId);
            }
            return next;
        });
    }

    /**
     * Asks for confirmation, then deletes and re-imports the playlist. Callers
     * keep their own entry-point guard (a disabled button, a pending row) —
     * this only re-checks `reporter.isBusy()` once the dialog is confirmed.
     */
    confirmAndRefresh(
        item: PlaylistMeta,
        reporter: XtreamRefreshProgressReporter
    ): void {
        this.dialogService.openConfirmDialog({
            title: this.translate.instant(
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.TITLE'
            ),
            message: this.translate.instant(
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.MESSAGE'
            ),
            confirmLabel: this.translate.instant('HOME.PLAYLISTS.REFRESH'),
            width: '400px',
            onConfirm: () => this.runRefresh(item, reporter),
        });
    }

    /**
     * Whether the playlist's catalog is being updated in place — by
     * « Actualiser » or by the day's update at launch (R5) — so its button
     * stays blocked meanwhile (C216 a).
     */
    isUpdating(playlistId: string): boolean {
        return this.dailyRefresh.isUpdating(playlistId);
    }

    /**
     * « Actualiser » (C216 a, Hugo, 29 Nov 2026 at 20:52): the day's update
     * (R5), at once. The catalog changes by difference while what is open
     * stays open — nothing is emptied, no confirmation, no route change, no
     * loading screen. A source with no fully imported catalog, a ticked
     * type whose import failed, was stopped or never ran, a restore waiting
     * for its catalog, or an older main process gets the re-import instead,
     * which is made for those and asks first. A backup's history or hidden
     * categories waiting for the provider's items no longer do (C219 b): the
     * update in place applies them itself.
     *
     * A list too short for its catalog is refused, and the refusal offers
     * « Appliquer quand même » (C221 c, Hugo, 30 Nov 2026: « Fais-le c. »):
     * his click runs the update again with `acceptShrunk`, those catalogs'
     * short lists then applied. The day's update offers nothing.
     */
    async refresh(
        item: PlaylistMeta,
        reporter: XtreamRefreshProgressReporter,
        acceptShrunk: readonly XtreamContentType[] = []
    ): Promise<void> {
        if (
            this.isRunning(item._id) ||
            this.isUpdating(item._id) ||
            this.activity.isBusy(item._id) ||
            reporter.isBusy(item._id)
        ) {
            return;
        }
        const run: XtreamRefreshRun = {
            playlistId: item._id,
            operationId:
                this.databaseService.createOperationId('xtream-update'),
            mode: 'update',
        };
        reporter.begin(run);
        let reimport = false;
        try {
            if (
                (await this.holdsUnselectedCatalog(item)) ||
                (await this.holdsUnfinishedType(item))
            ) {
                reimport = true;
                return;
            }
            await resetHostConnectivityGuard(this.dataService, item.serverUrl);
            this.say('UPDATING', item, 2000);
            const update = acceptShrunk.length
                ? await this.dailyRefresh.updateAccount(item, { acceptShrunk })
                : await this.dailyRefresh.updateAccount(item);
            if (update.status === 'done') {
                if (update.updateDate !== undefined) {
                    // The day is already saved; the store only follows it.
                    this.store.dispatch(
                        PlaylistActions.updatePlaylistMeta({
                            playlist: {
                                _id: item._id,
                                updateDate: update.updateDate,
                            } as PlaylistMeta,
                            persist: false,
                        })
                    );
                }
                if (update.shrunk.length)
                    this.offerApplyAnyway(item, reporter, update.shrunk);
                else if (update.updateDate === undefined)
                    this.say('NOT_READ', item, 6000);
                else this.say('UPDATED', item, 3000);
            } else {
                reimport =
                    update.status === 'unsupported' ||
                    update.reason === 'restore' ||
                    update.reason === 'not-imported';
            }
        } catch (error) {
            // The name only: a request error can carry the account's URL.
            console.error(
                'Error updating Xtream playlist:',
                error instanceof Error ? error.name : 'unknown'
            );
            this.say('ERROR', item, 3000);
        } finally {
            reporter.end(run);
            if (reimport) this.confirmAndRefresh(item, reporter);
        }
    }

    /**
     * A type unticked since its import still holds its catalog. The update in
     * place reads only the ticked types, so it would leave that catalog there;
     * the re-import, made for a changed selection, removes it and keeps its
     * history, favorites and positions (IPTVnator's refresh), and asks first.
     */
    private async holdsUnselectedCatalog(item: PlaylistMeta): Promise<boolean> {
        const selected = new Set(
            normalizeXtreamContentTypes(item.xtreamContentTypes)
        );
        for (const type of XTREAM_CONTENT_TYPES) {
            if (selected.has(type)) continue;
            if (await this.databaseService.hasXtreamContent(item._id, type))
                return true;
        }
        return false;
    }

    /**
     * A ticked type whose import failed, was stopped or never ran (R5-echoue).
     * The update in place reads only finished catalogs; before R5,
     * « Actualiser » re-imported every ticked type, so such a type is still
     * re-imported. An import still running is not: the busy guards above wait
     * for the ones this app runs, and the next opening of the account reads
     * again a type left « importing » by a closed app.
     */
    private async holdsUnfinishedType(item: PlaylistMeta): Promise<boolean> {
        for (const type of normalizeXtreamContentTypes(
            item.xtreamContentTypes
        )) {
            const status = await this.databaseService.getXtreamImportStatus(
                item._id,
                type
            );
            if (status !== 'completed' && status !== 'importing') return true;
        }
        return false;
    }

    /**
     * C221 c: the refusal of a short list, with « Appliquer quand même ».
     * Nothing applies without his click; the click updates again, these
     * catalogs' short lists accepted, through the same guards as the button.
     */
    private offerApplyAnyway(
        item: PlaylistMeta,
        reporter: XtreamRefreshProgressReporter,
        shrunk: readonly XtreamContentType[]
    ): void {
        this.snackBar
            .open(
                this.translate.instant(
                    'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK',
                    { name: item.title }
                ),
                this.translate.instant(
                    'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.APPLY_ANYWAY'
                ),
                { duration: SHRUNK_WITH_ACTION_MS }
            )
            .onAction()
            .subscribe(() => void this.refresh(item, reporter, shrunk));
    }

    private say(key: string, item: PlaylistMeta, duration: number): void {
        this.snackBar.open(
            this.translate.instant(
                `HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.${key}`,
                { name: item.title }
            ),
            undefined,
            { duration }
        );
    }

    /**
     * The content section of this playlist the user is on (`vod`, `series` or
     * `live`, a detail page counting as its section), when it is still enabled.
     */
    private sectionRefreshedFrom(
        item: PlaylistMeta
    ): 'vod' | 'live' | 'series' | null {
        const segments = (this.router.url ?? '').split(/[?#]/)[0].split('/');
        if (
            segments[1] !== 'workspace' ||
            segments[2] !== 'xtreams' ||
            decodeURIComponent(segments[3] ?? '') !== item._id
        ) {
            return null;
        }
        const enabled = normalizeXtreamContentTypes(
            item.xtreamContentTypes
        ).map((type) => (type === 'movie' ? 'vod' : type));
        const section = segments[4];
        return section === 'vod' || section === 'live' || section === 'series'
            ? enabled.includes(section)
                ? section
                : null
            : null;
    }

    private async runRefresh(
        item: PlaylistMeta,
        reporter: XtreamRefreshProgressReporter
    ): Promise<void> {
        // The shared registry also holds deletes, the startup auto-refresh
        // and M3U refreshes from either entry point.
        if (
            this.isRunning(item._id) ||
            this.activity.isBusy(item._id) ||
            reporter.isBusy(item._id)
        ) {
            return;
        }

        const operationId =
            this.databaseService.createOperationId('xtream-refresh');
        const run: XtreamRefreshRun = {
            playlistId: item._id,
            operationId,
            mode: 'reimport',
        };
        reporter.begin(run);
        this.setRunning(item._id, true);
        const release = this.activity.begin([item._id]);

        try {
            // Before anything destructive: this deletes the cached catalog and
            // then forces a route bootstrap whose status request an open
            // connectivity guard would fast-fail, leaving the user with no
            // catalog at all until the cooldown expires. Both entry points
            // reach the reset through here, which is the point of the shared
            // flow — see docs/architecture/host-connectivity-guard.md.
            await resetHostConnectivityGuard(this.dataService, item.serverUrl);

            // Show immediate feedback — deletion can take several seconds for
            // large playlists.
            this.snackBar.open(
                this.translate.instant(
                    'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.STARTED'
                ),
                undefined,
                { duration: 2000 }
            );
            await reporter.waitForVisibleProgress?.();

            // Migrate an older parked favorite list before replacing its state.
            // A durable receipt prevents replay after an explicit user removal.
            const pending = this.pendingRestoreService.getOrThrow(item._id);
            if (pending) {
                await this.databaseService.restoreXtreamFavoriteSnapshots(
                    item._id,
                    pending.favorites,
                    pending.favoritesRestoreId
                );
            }

            const recovery = await import('./xtream-refresh-recovery');
            const deferred = this.injector.get(
                recovery.XtreamDeferredCatalogRestoreService
            );
            if (pending && !pending.preservePlaybackPositions) {
                // An unfinished explicit archive keeps its authoritative state.
                await recovery.clearCatalogHistoryRecovery(
                    this.databaseService,
                    item._id
                );
            } else {
                let state: XtreamPendingRestoreState;
                let archivedHistory: XtreamBackupRecentlyViewedItem[];
                if (pending) {
                    const legacy =
                        await recovery.prepareLegacyCatalogHistoryRecovery(
                            this.databaseService,
                            deferred,
                            item._id,
                            pending
                        );
                    const catalogSnapshot =
                        pending.catalogSnapshot ??
                        (legacy
                            ? {
                                  key: legacy.key,
                                  generation: legacy.generation,
                              }
                            : undefined);
                    state = {
                        ...pending,
                        recentlyViewed: [],
                        hiddenCategories: (
                            await recovery.readCatalogRecoveryVisibility(
                                this.databaseService,
                                item._id,
                                pending.hiddenCategories
                            )
                        ).hiddenCategories,
                        ...(catalogSnapshot ? { catalogSnapshot } : {}),
                    };
                    const archive = deferred.getSnapshot(item._id);
                    const ownsArchive =
                        pending.catalogSnapshot?.key === archive.key &&
                        pending.catalogSnapshot.generation ===
                            archive.generation;
                    archivedHistory = ownsArchive
                        ? archive.state.recentlyViewed
                        : [];
                } else {
                    const captured =
                        await recovery.captureCatalogCacheRecoveryState(
                            this.databaseService,
                            deferred,
                            item._id,
                            normalizeXtreamContentTypes(item.xtreamContentTypes)
                        );
                    state = captured.state;
                    archivedHistory = captured.archivedHistory;
                }
                if (!this.pendingRestoreService.set(item._id, state))
                    throw new Error(
                        `Parking pending restore state for "${item._id}" failed.`
                    );
                await recovery.beginCatalogHistoryRecovery(
                    this.databaseService,
                    item._id,
                    XTREAM_CONTENT_TYPES,
                    archivedHistory
                );
            }

            // Recovery is durable before deletion. Current positions remain in
            // their own store; the cache policy never rewinds them on retry.
            const updateDate = Date.now();
            await Promise.all([
                this.databaseService.deleteXtreamPlaylistContent(item._id, {
                    operationId,
                    contentTypes: item.xtreamContentTypes,
                    onEvent: (event) => reporter.report(run, event),
                }),
                this.databaseService.updateXtreamPlaylistDetails({
                    id: item._id,
                    updateDate,
                }),
            ]);

            // Update the timestamp in NgRx / IndexedDB
            measureRendererPerformancePhase(
                RENDERER_PERFORMANCE_PHASE.XTREAM_REFRESH_META,
                () =>
                    this.store.dispatch(
                        PlaylistActions.updatePlaylistMeta({
                            playlist: { ...item, updateDate },
                        })
                    ),
                () => ({ items: 1 })
            );

            // Navigate to the playlist to trigger re-import — back to the
            // section the refresh came from (Aurora: « Rafraîchir » also sits in
            // the Séries and Direct toolbars), else the first enabled one.
            const section =
                this.sectionRefreshedFrom(item) ??
                getXtreamContentRoute(item.xtreamContentTypes);
            await this.router.navigate([
                '/workspace',
                'xtreams',
                item._id,
                ...(section ? [section] : []),
            ]);
        } catch (error) {
            if (!isDbAbortError(error)) {
                console.error('Error refreshing Xtream playlist:', error);
                this.snackBar.open(
                    this.translate.instant(
                        'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR'
                    ),
                    undefined,
                    { duration: 3000 }
                );
            }
        } finally {
            this.setRunning(item._id, false);
            release();
            reporter.end(run);
        }
    }
}
