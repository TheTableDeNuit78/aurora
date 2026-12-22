import { inject, Injectable, Injector, signal } from '@angular/core';
import {
    isXtreamAccountPlaylist,
    normalizeXtreamContentTypes,
    xtreamServerCandidates,
    type PlaylistMeta,
    type XtreamCatalogUpdateOutcome,
    type XtreamContentType,
} from '@iptvnator/shared/interfaces';
import { DatabaseService } from './database-electron.service';
import type * as DailyRefreshRestore from './xtream-daily-refresh-restore';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';

/** What waits for the provider, read before an update (C219 b). */
interface WaitingRestore {
    readonly restore: typeof DailyRefreshRestore;
    readonly waiting: DailyRefreshRestore.XtreamWaitingRestore;
}

/** C207 b (Hugo, 29 Nov 2026): at most once a day per Xtream account. */
export const XTREAM_DAILY_UPDATE_MS = 24 * 60 * 60 * 1000;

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
          /** Set when every catalog was read: the next update waits a day. */
          updateDate?: number;
          /** Catalogs a list too short for its catalog kept as they were. */
          shrunk: XtreamContentType[];
          /** True when a row or a category changed. */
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
    /** A signal, so a button reading `isUpdating` stays blocked meanwhile. */
    private readonly running = signal<ReadonlySet<string>>(new Set());
    private readonly changedState = signal<{
        playlistId: string;
        at: number;
    } | null>(null);
    /** The last account whose catalog changed: open lists read it again. */
    readonly changed = this.changedState.asReadonly();
    private readonly listeners = new Set<
        (update: XtreamAccountUpdated) => void
    >();

    /**
     * Told each update that wrote its account's day or changed its catalog,
     * once written: the open account takes the new day in place, before its
     * route compares it — a moved day re-opens an account, its grid a
     * skeleton for a moment (R5-cache-vide) —, and its lists read a changed
     * catalog again (R5-cache). Returns the way to stop listening.
     */
    observeUpdates(
        listener: (update: XtreamAccountUpdated) => void
    ): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    isDue(playlist: PlaylistMeta, now = Date.now()): boolean {
        if (!isXtreamAccountPlaylist(playlist)) return false;
        const last = Number(playlist.updateDate);
        return !Number.isFinite(last) || now - last >= XTREAM_DAILY_UPDATE_MS;
    }

    isUpdating(playlistId: string): boolean {
        return this.running().has(playlistId);
    }

    /**
     * `acceptShrunk` (C221 c, Hugo, 30 Nov 2026: « Fais-le c. »): the
     * catalogs whose short list Hugo applies anyway, from his click in the
     * refusal of « Rafraîchir » or « Préparer »; never the day's update.
     */
    async updateAccount(
        playlist: PlaylistMeta,
        options: { readonly acceptShrunk?: readonly XtreamContentType[] } = {}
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
            const outcome = await this.db.updateXtreamCatalog({
                playlistId: id,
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
            });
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
                if (type.skipped && type.skipped !== 'not-imported')
                    read = false;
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
            if (changed) {
                this.changedState.set({ playlistId: id, at: Date.now() });
            }
            if (changed || updateDate !== undefined) {
                const update: XtreamAccountUpdated = {
                    playlistId: id,
                    changed,
                    ...(updateDate === undefined ? {} : { updateDate }),
                };
                for (const listener of [...this.listeners]) {
                    // A reader that fails is its own: the update is done.
                    try {
                        listener(update);
                    } catch {
                        // Nothing to undo here.
                    }
                }
            }
            return {
                status: 'done',
                outcome,
                ...(updateDate === undefined ? {} : { updateDate }),
                shrunk,
                changed,
            };
        } finally {
            this.setUpdating(id, false);
        }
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
