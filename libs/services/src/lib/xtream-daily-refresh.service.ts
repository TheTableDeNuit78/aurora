import { inject, Injectable, Injector, signal } from '@angular/core';
import {
    isXtreamAccountPlaylist,
    normalizeXtreamContentTypes,
    xtreamServerCandidates,
    type PlaylistMeta,
    type XtreamCatalogUpdateOutcome,
    type XtreamCatalogUpdateRequest,
    type XtreamContentType,
} from '@iptvnator/shared/interfaces';
import { DatabaseService } from './database-electron.service';
import type * as DailyRefreshRestore from './xtream-daily-refresh-restore';
import {
    XTREAM_OPEN_CATALOGS,
    type XtreamOpenCatalog,
} from './xtream-open-catalogs';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';

/** What waits for the provider, read before an update (C219 b). */
interface WaitingRestore {
    readonly restore: typeof DailyRefreshRestore;
    readonly waiting: DailyRefreshRestore.XtreamWaitingRestore;
}

/**
 * How long an Xtream account waits after an update read in full: 6 h, four
 * updates a day (3R-NOUVEAUTES-6H, choice 1 b; Hugo, 1 Dec 2026 at 01:28:
 * « choix 1 b »). Once a day before (C207 b, 29 Nov 2026). The name stays:
 * the notes and the rules cite it.
 */
export const XTREAM_DAILY_UPDATE_MS = 6 * 60 * 60 * 1000;

/**
 * 3R-NOUVEAUTES-1H-USAGE (C369 c; Hugo, 5 Dec 2026 at 19:51: « fait C »):
 * while Hugo uses the app — it opened, he clicked or typed in it, or opened
 * the dashboard, the films or the series within the last hour —, an
 * account read in full an hour ago is due again. Left alone, the app keeps
 * {@link XTREAM_DAILY_UPDATE_MS}. His provider says nothing of a list that
 * did not change (no ETag, no Last-Modified, no length: read on 5 Dec at
 * 19:48), so a due account is downloaded whole.
 */
export const XTREAM_IN_USE_UPDATE_MS = 60 * 60 * 1000;

/**
 * Said on `window` each time an account's catalog changed, once its lists
 * may reload — after `waitBeforeReload`, so never over a playback when the
 * automatic update hands it one (3R-NOUVEAUTES-NOTIF; Hugo, 1 Dec 2026 at
 * 01:25: « recharge l'ecran […] asns voir visuel de changement »). The
 * dashboard's newest-titles rails read again on it
 * (`connectDashboardRecentlyAdded`). An event rather than this service: the
 * dashboard is the first screen, and this service stays off its chunk
 * (R-octets-initiaux). `detail`: `{ playlistId }`.
 */
export const XTREAM_CATALOG_CHANGED_EVENT = 'aurora-xtream-catalog-changed';

export type XtreamAccountUpdate =
    /**
     * Not an Xtream account, an update already running (`busy`), a restore
     * waiting for its catalog, or no catalog fully imported yet.
     */
    | {
          status: 'skipped';
          reason: 'not-xtream' | 'busy' | 'restore' | 'not-imported';
      }
    /** An older main process, without the update. */
    | { status: 'unsupported' }
    | {
          status: 'done';
          outcome: XtreamCatalogUpdateOutcome;
          /**
           * Set when every catalog was read: the next update waits
           * {@link XTREAM_DAILY_UPDATE_MS}.
           */
          updateDate?: number;
          /** Catalogs a list too short for its catalog kept as they were. */
          shrunk: XtreamContentType[];
          /** True when a row or a category changed. */
          changed: boolean;
      };

/** What the first import of a new account did (3B-COMPTE-NEUF-PREPARE). */
export type XtreamNewAccountImport =
    /**
     * Not an Xtream account, an update already running (`busy`), or no ticked
     * catalog left that no import ever filled — or one whose import failed,
     * stopped or runs: its route takes those (C220 b).
     */
    | { status: 'skipped'; reason: 'not-xtream' | 'busy' | 'not-new' }
    /** An older main process, without the update. */
    | { status: 'unsupported' }
    | {
          status: 'done';
          outcome: XtreamCatalogUpdateOutcome;
          /** Set once every ticked catalog is written: the account is ready. */
          updateDate?: number;
          /** True when a row or a category was written. */
          changed: boolean;
      };

/** An account's update, told to the open lists once written. */
export interface XtreamAccountUpdated {
    readonly playlistId: string;
    /** The day written, when every catalog was read. */
    readonly updateDate?: number;
    /** True when a row or a category changed: the lists read them again. */
    readonly changed: boolean;
}

/**
 * R5-cache (C207 b; « Actualiser », C216 a): the day's update and
 * « Actualiser » change an account's catalogs in place, in the database. When
 * that account is the one open, its lists read them again — the same silent
 * reload as a content-language change: the categories, then the rows a visit
 * already read; no loading screen, and the selection stays (the ids are
 * kept). A reload asked while the account is still being opened waits for it
 * (`reloadAfterInitialization`, `with-content.feature.ts`).
 *
 * R5-cache-vide: the open account first takes the day its update wrote. Its
 * route re-opens an account whose day moved (`shouldBootstrapXtreamPlaylist`:
 * IPTVnator's refresh deleted and re-imported it) — `resetStore`, the grid's
 * skeleton for 60 to 240 ms, at each « Actualiser » and each day's update
 * while Films, Séries or Direct was open (e2e-r5-f, 6 times out of 6). Told
 * here, synchronously, before the playlists' store is, the route finds the
 * day it holds.
 *
 * Here, with the update, not in the store (R-octets-initiaux): the store only
 * joins `XTREAM_OPEN_CATALOGS`, the startup files carry no more.
 */
export function tellOpenCatalogs(
    catalogs: Iterable<XtreamOpenCatalog>,
    { playlistId, updateDate, changed }: XtreamAccountUpdated
): void {
    for (const catalog of [...catalogs]) {
        // A store that fails is its own: the update is done.
        try {
            if (catalog.playlistId() !== playlistId) continue;
            if (updateDate !== undefined)
                catalog.updatePlaylist({ updateDate });
            if (!changed) continue;
            // Both log their own failure.
            void catalog
                .reloadCategories()
                .then(() => catalog.reloadCachedContent())
                .catch(() => undefined);
        } catch {
            // Nothing to undo here.
        }
    }
}

/**
 * 3R-NOUVEAUTES-NOTIF: the window told an account's catalog changed. What
 * listens is its own: the update is done.
 */
function announceCatalogChanged(playlistId: string): void {
    try {
        window.dispatchEvent(
            new CustomEvent(XTREAM_CATALOG_CHANGED_EVENT, {
                detail: { playlistId },
            })
        );
    } catch {
        // Nothing to undo here.
    }
}

/**
 * The account's catalogs updated by difference in the main process: it
 * downloads the lists and the worker applies them; only the counts come here.
 * Null where the bridge cannot (an older main process). Here, with the update
 * that alone calls it: a `DatabaseService` method sat on the startup files
 * (R-octets-initiaux).
 */
async function updateCatalogInMain(
    request: XtreamCatalogUpdateRequest
): Promise<XtreamCatalogUpdateOutcome | null> {
    if (typeof window.electron?.xtreamUpdateCatalog !== 'function') return null;
    return window.electron.xtreamUpdateCatalog(request);
}

/** The account's lists to download: its addresses, its login, its agent. */
function catalogRequest(
    playlist: PlaylistMeta & {
        serverUrl: string;
        username: string;
        password: string;
    },
    types: XtreamContentType[],
    acceptShrunk: XtreamContentType[] = []
): XtreamCatalogUpdateRequest {
    return {
        playlistId: playlist._id,
        types,
        url: playlist.serverUrl,
        fallbackUrls: xtreamServerCandidates(
            playlist.serverUrl,
            playlist.backupServerUrls
        ).slice(1),
        username: playlist.username,
        password: playlist.password,
        ...(playlist.userAgent?.trim()
            ? { userAgent: playlist.userAgent.trim() }
            : {}),
        ...(acceptShrunk.length ? { acceptShrunk } : {}),
    };
}

/**
 * R5 (C207 b; « Actualiser », C216 a): an Xtream account's catalogs updated
 * by difference, its films, series and channels keeping their ids, so its
 * favorites, history and positions stay. The main process downloads the
 * lists and the worker applies them; no route changes, and no loading screen.
 *
 * It takes no source activity hold: playback holds its source, and the
 * account's route waits for its source to be idle — an update holding it
 * would stop what Hugo watches from opening. Imports are kept apart by the
 * worker (a catalog not fully imported is never updated) and restores here.
 */
@Injectable({ providedIn: 'root' })
export class XtreamDailyRefreshService {
    private readonly db = inject(DatabaseService);
    private readonly pending = inject(XtreamPendingRestoreService);
    private readonly injector = inject(Injector);
    /** The Xtream stores built; the open account is among them (R5-cache). */
    private readonly openCatalogs = inject(XTREAM_OPEN_CATALOGS);
    /** A signal, so a button reading `isUpdating` stays blocked meanwhile. */
    private readonly running = signal<ReadonlySet<string>>(new Set());
    private readonly changedState = signal<{
        playlistId: string;
        at: number;
    } | null>(null);
    /** The last account whose catalog changed: open lists read it again. */
    readonly changed = this.changedState.asReadonly();
    /**
     * The accounts whose catalog changed in the database while the screens
     * still show the lists from before: a reload waiting for the end of a
     * film (`tellOnceWaited`), or an update stopped by an error once a first
     * catalog was written. The next update reads their lists again, even when
     * it finds nothing new (Hugo #3070, 28 Dec 2026): « est à jour » was said
     * over the old list.
     */
    private readonly untold = new Set<string>();

    /**
     * `period`: {@link XTREAM_DAILY_UPDATE_MS}, or
     * {@link XTREAM_IN_USE_UPDATE_MS} while Hugo uses the app.
     */
    isDue(
        playlist: PlaylistMeta,
        now = Date.now(),
        period = XTREAM_DAILY_UPDATE_MS
    ): boolean {
        if (!isXtreamAccountPlaylist(playlist)) return false;
        const last = Number(playlist.updateDate);
        return !Number.isFinite(last) || now - last >= period;
    }

    isUpdating(playlistId: string): boolean {
        return this.running().has(playlistId);
    }

    /**
     * `acceptShrunk` (C221 c, Hugo, 30 Nov 2026: « Fais-le c. »): the
     * catalogs whose short list Hugo applies anyway, from his click in the
     * refusal of « Rafraîchir » or « Préparer »; never the day's update.
     *
     * `waitBeforeReload` (3R-NOUVEAUTES-AUTO, C251 b; Hugo, 1 Dec 2026:
     * « il recharge l'ecran ou il est sauf sil est entrain de lire un
     * film.serieou direct »): what a changed catalog's reload waits for — the
     * open lists and `changed`; the day's update hands it the end of a
     * playback. The database, the open account's day and the result come at
     * the same moment as without it, and the account is no longer « en cours »
     * meanwhile: « Actualiser » stays usable, and reloads at once, without it,
     * even with nothing new (`untold`).
     */
    async updateAccount(
        playlist: PlaylistMeta,
        options: {
            readonly acceptShrunk?: readonly XtreamContentType[];
            readonly waitBeforeReload?: () => Promise<void>;
        } = {}
    ): Promise<XtreamAccountUpdate> {
        const id = playlist._id;
        if (!isXtreamAccountPlaylist(playlist))
            return { status: 'skipped', reason: 'not-xtream' };
        if (this.isUpdating(id)) return { status: 'skipped', reason: 'busy' };
        if (this.hasPendingRestore(id))
            return { status: 'skipped', reason: 'restore' };
        this.setUpdating(id, true);
        try {
            // Only what was fully imported; an import fills the rest.
            const types: XtreamContentType[] = [];
            for (const type of normalizeXtreamContentTypes(
                playlist.xtreamContentTypes
            )) {
                if (
                    (await this.db.getXtreamImportStatus(id, type)) ===
                    'completed'
                )
                    types.push(type);
            }
            if (types.length === 0)
                return { status: 'skipped', reason: 'not-imported' };
            const waiting = await this.readWaitingRestore(id);
            const acceptShrunk = types.filter((type) =>
                options.acceptShrunk?.includes(type)
            );
            const outcome = await updateCatalogInMain(
                catalogRequest(playlist, types, acceptShrunk)
            );
            if (!outcome) return { status: 'unsupported' };
            const shrunk: XtreamContentType[] = [];
            let read = true;
            let changed = false;
            for (const type of outcome.types) {
                if (!type.downloaded) {
                    read = false;
                    continue;
                }
                if (type.skipped === 'shrunk') shrunk.push(type.type);
                // Whatever the guard, the catalog kept is not up to date.
                if (type.skipped) read = false;
                if (
                    type.added +
                        type.updated +
                        type.removed +
                        type.categoriesAdded +
                        type.categoriesRenamed +
                        type.categoriesRemoved >
                    0
                )
                    changed = true;
            }
            if (
                waiting &&
                (await this.applyWaitingRestore(playlist, outcome, waiting))
            )
                changed = true;
            let updateDate: number | undefined;
            if (read) {
                updateDate = Date.now();
                await this.db.updateXtreamPlaylistDetails({ id, updateDate });
            }
            const reload = changed || this.untold.has(id);
            if (reload || updateDate !== undefined) {
                const update: XtreamAccountUpdated = {
                    playlistId: id,
                    changed: reload,
                    ...(updateDate === undefined ? {} : { updateDate }),
                };
                if (reload && options.waitBeforeReload) {
                    // The day now, as without the wait: the open account
                    // takes it before the store does (R5-cache-vide).
                    if (updateDate !== undefined)
                        tellOpenCatalogs(this.openCatalogs, {
                            playlistId: id,
                            updateDate,
                            changed: false,
                        });
                    this.tellOnceWaited(options.waitBeforeReload, update);
                } else {
                    this.tell(update);
                }
            }
            return {
                status: 'done',
                outcome,
                ...(updateDate === undefined ? {} : { updateDate }),
                shrunk,
                changed,
            };
        } catch (error) {
            // A catalog may be written before what failed.
            this.untold.add(id);
            throw error;
        } finally {
            this.setUpdating(id, false);
        }
    }

    /**
     * 3B-COMPTE-NEUF-PREPARE: the ticked catalogs no import ever filled
     * (`'idle'`), when every other one is `completed`. None while an import
     * failed, stopped or runs: the account's route takes those (C220 b).
     */
    async newCatalogs(playlist: PlaylistMeta): Promise<XtreamContentType[]> {
        if (!isXtreamAccountPlaylist(playlist)) return [];
        const fresh: XtreamContentType[] = [];
        for (const type of normalizeXtreamContentTypes(
            playlist.xtreamContentTypes
        )) {
            const status = await this.db.getXtreamImportStatus(
                playlist._id,
                type
            );
            if (status === 'idle') fresh.push(type);
            else if (status !== 'completed') return [];
        }
        return fresh;
    }

    /**
     * 3B-COMPTE-NEUF-PREPARE (Hugo, 3 Dec 2026 at 19:25: « il doit se faire
     * direct quand je met ma save ou un nouveau compte »): an account whose
     * catalogs were never imported — restored by its backup, added by the
     * phone — imported in the background, without being opened: the main
     * process downloads its lists, the worker writes each catalog whole
     * (`importXtreamCatalogFirst`). No loading screen, no toast. Once every
     * ticked catalog is written, `afterCatalog` (the backup's parked restore,
     * as the route applies it), then the account's day; the dashboard reads
     * its rails again ({@link XTREAM_CATALOG_CHANGED_EVENT}). A catalog not
     * read keeps no status: the next pass tries it again.
     */
    async importNewAccount(
        playlist: PlaylistMeta,
        options: { readonly afterCatalog?: () => Promise<void> } = {}
    ): Promise<XtreamNewAccountImport> {
        const id = playlist._id;
        if (!isXtreamAccountPlaylist(playlist))
            return { status: 'skipped', reason: 'not-xtream' };
        if (this.isUpdating(id)) return { status: 'skipped', reason: 'busy' };
        this.setUpdating(id, true);
        try {
            const types = await this.newCatalogs(playlist);
            if (types.length === 0)
                return { status: 'skipped', reason: 'not-new' };
            const outcome = await updateCatalogInMain(
                catalogRequest(playlist, types)
            );
            if (!outcome) return { status: 'unsupported' };
            let ready = outcome.types.length === types.length;
            let changed = false;
            for (const type of outcome.types) {
                if (!type.downloaded || !type.applied || type.skipped) {
                    ready = false;
                    continue;
                }
                if (type.added + type.categoriesAdded > 0) changed = true;
            }
            let updateDate: number | undefined;
            try {
                if (ready) {
                    await options.afterCatalog?.();
                    updateDate = Date.now();
                    await this.db.updateXtreamPlaylistDetails({
                        id,
                        updateDate,
                    });
                }
            } finally {
                // Written is written: told even when the restore failed.
                if (changed || updateDate !== undefined)
                    this.tell({
                        playlistId: id,
                        changed,
                        ...(updateDate === undefined ? {} : { updateDate }),
                    });
            }
            return {
                status: 'done',
                outcome,
                changed,
                ...(updateDate === undefined ? {} : { updateDate }),
            };
        } finally {
            this.setUpdating(id, false);
        }
    }

    /**
     * An update told: `changed` set when its catalog changed, the open
     * account first, synchronously (R5-cache-vide), then, when it changed,
     * the window ({@link XTREAM_CATALOG_CHANGED_EVENT}).
     * `dayTold`: the open account already holds the day (`tellOnceWaited`).
     */
    private tell(update: XtreamAccountUpdated, dayTold = false): void {
        if (update.changed) {
            this.untold.delete(update.playlistId);
            this.changedState.set({
                playlistId: update.playlistId,
                at: Date.now(),
            });
        }
        tellOpenCatalogs(
            this.openCatalogs,
            dayTold
                ? { playlistId: update.playlistId, changed: update.changed }
                : update
        );
        if (update.changed) announceCatalogChanged(update.playlistId);
    }

    /**
     * 3R-NOUVEAUTES-AUTO: a changed catalog's reload, once the wait is over —
     * apart from `updateAccount`, whose account is no longer « en cours » by
     * then. A wait that fails reloads all the same: stale lists are worse.
     */
    private tellOnceWaited(
        wait: () => Promise<void>,
        update: XtreamAccountUpdated
    ): void {
        this.untold.add(update.playlistId);
        void Promise.resolve()
            .then(wait)
            .catch(() => undefined)
            .then(() => {
                // A click told it meanwhile: not read a second time.
                if (!this.untold.has(update.playlistId)) return;
                this.tell(update, true);
            });
    }

    /**
     * C219 b: what waits for the provider, read before the update (loaded on
     * demand, off the startup path). Never a reason to stop the update.
     */
    private async readWaitingRestore(
        id: string
    ): Promise<WaitingRestore | null> {
        try {
            const restore = await import('./xtream-daily-refresh-restore');
            return {
                restore,
                waiting: await restore.readXtreamWaitingRestore(
                    this.db,
                    this.injector,
                    id
                ),
            };
        } catch (error) {
            console.warn(
                'Waiting restore unreadable before the catalog update:',
                error instanceof Error ? error.name : 'unknown'
            );
            return null;
        }
    }

    /**
     * C219 b: the update applies, itself, what waits and came back. Its
     * failure never fails the update: the native journal stays, and the next
     * update or a re-import takes it again. True when something may have
     * changed, so the open lists read again.
     */
    private async applyWaitingRestore(
        playlist: PlaylistMeta,
        outcome: XtreamCatalogUpdateOutcome,
        { restore, waiting }: WaitingRestore
    ): Promise<boolean> {
        try {
            return await restore.applyXtreamWaitingRestore(
                this.db,
                playlist,
                outcome,
                waiting
            );
        } catch (error) {
            console.warn(
                'Waiting restore not applied after the catalog update:',
                error instanceof Error ? error.name : 'unknown'
            );
            // Part of it may be written: the lists read again, for nothing at worst.
            return true;
        }
    }

    private setUpdating(id: string, updating: boolean): void {
        this.running.update((current) => {
            const next = new Set(current);
            if (updating) next.add(id);
            else next.delete(id);
            return next;
        });
    }

    /** A restore waits for its catalog, or cannot be read: not now. */
    private hasPendingRestore(id: string): boolean {
        try {
            return this.pending.getOrThrow(id) !== null;
        } catch {
            return true;
        }
    }
}
