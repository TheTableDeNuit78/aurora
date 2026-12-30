import { computed, inject, Injectable, Injector, signal } from '@angular/core';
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
    type XtreamContentType,
} from '@iptvnator/shared/interfaces';
import {
    measureRendererPerformancePhase,
    RENDERER_PERFORMANCE_PHASE,
} from '@iptvnator/shared/logging';
import { sayXtreamUpdated } from './xtream-refresh-updated-toast';

/**
 * How long the refusal of a short list stays, with its « Appliquer quand
 * même » (C221 c): longer than a message alone, to read it and decide.
 */
const SHRUNK_WITH_ACTION_MS = 15_000;

/**
 * The mark a stopped import leaves so that opening the account does not start
 * it again on its own — the same key as
 * `cancelledPlaylistInitializationLockKey` in `with-content.feature.ts`.
 * « Actualiser » is an explicit ask to import, so the scoped re-import lifts
 * it, as the import screen's « Réessayer » does (C220 b).
 */
const cancelledInitializationLockKey = (playlistId: string): string =>
    `xtream-init-cancelled:${playlistId}`;

/** Identifies one confirmed run, so a reporter can scope its own state to it. */
export interface XtreamRefreshRun {
    readonly playlistId: string;
    readonly operationId: string;
    /**
     * `update`: the catalog updated in place, nothing emptied (C216 a);
     * `reimport`: deleted then imported again on the account's route — every
     * ticked type, or only those whose import did not finish (C220 b).
     */
    readonly mode: 'update' | 'reimport';
}

/**
 * C220 b: a re-import limited to the ticked types whose import failed, was
 * stopped or never ran; the finished catalogs are kept as they are.
 */
interface XtreamRefreshScope {
    readonly types: readonly XtreamContentType[];
    /**
     * False when the update in place just showed a message of its own (an
     * error, a list not read, a short list's offer) that the re-import's
     * « started » would otherwise cover at once.
     */
    readonly announce: boolean;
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
 * that must survive it, and navigate so the portal route re-imports everything
 * — or, from « Actualiser », only the types whose import did not finish
 * (C220 b).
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

    private readonly runs = signal(0);

    /**
     * Whether « Actualiser » is at work on any account, from the bar or from
     * the accounts page: the bar then shows its ring (idea 111). The day's
     * update at launch is not one of them, and stays silent (R5).
     */
    readonly isWorking = computed(() => this.runs() > 0);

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
     * loading screen. A ticked type whose import failed, was stopped or never
     * ran is then imported on its own (C220 b, Hugo, 30 Nov 2026 at 00:41):
     * only what it left behind is emptied, its user data parked first, the
     * finished catalogs kept, and nothing asked. A source with no fully
     * imported catalog and nothing to import that way, a restore waiting for
     * its catalog, or an older main process gets the re-import instead,
     * which is made for those and asks first. A backup's history or hidden
     * categories waiting for the provider's items no longer do (C219 b): the
     * update in place applies them itself.
     *
     * A type unticked since its import is left alone, hidden, its history and
     * favorites whole (C597 B, Hugo, 20 Dec 2026: « 597B. »): it used to ask
     * for the re-import, which never emptied it, so every « Actualiser »
     * asked again. With nothing ticked, one message says so.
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
        if (!normalizeXtreamContentTypes(item.xtreamContentTypes).length) {
            this.say('NOTHING_SELECTED', item, 6000);
            return;
        }
        const run: XtreamRefreshRun = {
            playlistId: item._id,
            operationId:
                this.databaseService.createOperationId('xtream-update'),
            mode: 'update',
        };
        reporter.begin(run);
        this.runs.update((runs) => runs + 1);
        let reimport = false;
        // C220 b: the ticked types whose import did not finish, imported on
        // their own once the finished ones are updated in place.
        let unfinished: readonly XtreamContentType[] = [];
        let importUnfinished = false;
        let announce = true;
        try {
            unfinished = await this.unfinishedTypes(item);
            importUnfinished = unfinished.length > 0;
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
                if (update.shrunk.length) {
                    this.offerApplyAnyway(item, reporter, update.shrunk);
                    announce = false;
                } else if (update.updateDate === undefined) {
                    // « Gardé tel quel » is said of the whole catalog only
                    // when none of its lists was read (Hugo #3070).
                    const partly = update.outcome.types.some(
                        (type) => type.downloaded && !type.skipped
                    );
                    if (partly) this.say('NOT_READ_PARTLY', item, 8000);
                    else this.say('NOT_READ', item, 6000);
                    announce = false;
                } else if (!importUnfinished) {
                    // Not « up to date » while a type is still to import;
                    // with its new films and series, and « Voir » (C322 A).
                    await sayXtreamUpdated(this.injector, item, update.outcome);
                }
            } else {
                reimport =
                    update.status === 'unsupported' ||
                    update.reason === 'restore' ||
                    (update.reason === 'not-imported' && !importUnfinished);
                // Busy, or not an Xtream source: nothing is imported either.
                if (
                    update.status === 'skipped' &&
                    update.reason !== 'not-imported'
                )
                    importUnfinished = false;
            }
        } catch (error) {
            // The name only: a request error can carry the account's URL.
            console.error(
                'Error updating Xtream playlist:',
                error instanceof Error ? error.name : 'unknown'
            );
            this.say('ERROR', item, 3000);
            // The unfinished types are still imported, as before C220 b,
            // without covering this message.
            announce = false;
        } finally {
            reporter.end(run);
            this.runs.update((runs) => runs - 1);
            if (reimport) this.confirmAndRefresh(item, reporter);
            else if (importUnfinished)
                await this.runRefresh(item, reporter, {
                    types: unfinished,
                    announce,
                });
        }
    }

    /**
     * The ticked types whose import failed, was stopped or never ran
     * (R5-echoue). The update in place reads only finished catalogs, so
     * « Actualiser » imports these again — on their own since C220 b, the
     * finished catalogs kept and nothing asked. A type left « importing » by
     * an app closed meanwhile is one of them: skipped, « est à jour » was said
     * over half a catalog. An import running now holds its account busy: the
     * guards of `refresh` and `runRefresh` leave it alone.
     */
    private async unfinishedTypes(
        item: PlaylistMeta
    ): Promise<XtreamContentType[]> {
        const unfinished: XtreamContentType[] = [];
        for (const type of normalizeXtreamContentTypes(
            item.xtreamContentTypes
        )) {
            const status = await this.databaseService.getXtreamImportStatus(
                item._id,
                type
            );
            if (status !== 'completed') unfinished.push(type);
        }
        return unfinished;
    }

    /**
     * Which of these types still hold rows, categories or items, that an
     * unfinished import left behind. Opening the account again does not
     * replace them (both are written with `onConflictDoNothing`), so they are
     * emptied first; a type that never ran holds none and is not touched.
     */
    private async typesHoldingRows(
        playlistId: string,
        types: readonly XtreamContentType[]
    ): Promise<XtreamContentType[]> {
        const holding: XtreamContentType[] = [];
        for (const type of types) {
            const [categories, content] = await Promise.all([
                this.databaseService.hasXtreamCategories(
                    playlistId,
                    type === 'movie' ? 'movies' : type
                ),
                this.databaseService.hasXtreamContent(playlistId, type),
            ]);
            if (categories || content) holding.push(type);
        }
        return holding;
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

    /**
     * Empties the ticked catalogs, their user data parked first, then opens
     * the account so its route imports them again. With a `scope` (C220 b),
     * only the scope's types are emptied — and only those that left rows
     * behind — while the finished catalogs stay, read back from the
     * database when the account opens.
     */
    private async runRefresh(
        item: PlaylistMeta,
        reporter: XtreamRefreshProgressReporter,
        scope?: XtreamRefreshScope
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
        this.runs.update((runs) => runs + 1);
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
            if (scope?.announce !== false)
                this.snackBar.open(
                    this.translate.instant(
                        'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.STARTED'
                    ),
                    undefined,
                    { duration: 2000 }
                );
            await reporter.waitForVisibleProgress?.();

            // `null`: every ticked type, as before C220 b.
            const leftovers = scope
                ? await this.typesHoldingRows(item._id, scope.types)
                : null;
            const emptying = leftovers === null || leftovers.length > 0;
            if (emptying)
                await this.parkCatalogRecovery(
                    item,
                    leftovers ??
                        normalizeXtreamContentTypes(item.xtreamContentTypes)
                );

            // Recovery is durable before deletion. Current positions remain in
            // their own store; the cache policy never rewinds them on retry.
            const updateDate = Date.now();
            await Promise.all([
                emptying
                    ? this.databaseService.deleteXtreamPlaylistContent(
                          item._id,
                          {
                              operationId,
                              contentTypes: leftovers
                                  ? [...leftovers]
                                  : item.xtreamContentTypes,
                              onEvent: (event) => reporter.report(run, event),
                          }
                      )
                    : undefined,
                // A new day re-opens the account on its route, even the one
                // already open (`shouldBootstrapXtreamPlaylist`).
                this.databaseService.updateXtreamPlaylistDetails({
                    id: item._id,
                    updateDate,
                }),
            ]);

            if (scope) {
                try {
                    localStorage.removeItem(
                        cancelledInitializationLockKey(item._id)
                    );
                } catch {
                    // Storage unavailable: the import screen's « Réessayer »
                    // still lifts it.
                }
            }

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
            // the Séries and Direct toolbars), else the first enabled one —
            // for C220 b, the first one being imported.
            const section =
                this.sectionRefreshedFrom(item) ??
                getXtreamContentRoute(scope?.types ?? item.xtreamContentTypes);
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
            this.runs.update((runs) => runs - 1);
        }
    }

    /** The parking lives in a file loaded only when a refresh empties something. */
    private async parkCatalogRecovery(
        item: PlaylistMeta,
        types: readonly XtreamContentType[]
    ): Promise<void> {
        const { parkCatalogRecovery } = await import('./xtream-refresh-park');
        await parkCatalogRecovery(
            {
                databaseService: this.databaseService,
                pendingRestoreService: this.pendingRestoreService,
                injector: this.injector,
                activity: this.activity,
            },
            item,
            types
        );
    }
}
