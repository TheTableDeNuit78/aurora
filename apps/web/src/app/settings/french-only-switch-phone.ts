import { inject, Injectable, Injector } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { isXtreamAccountPlaylist } from '@iptvnator/shared/interfaces';
import { PlaylistsService } from '@iptvnator/services';
import {
    XTREAM_DATA_SOURCE,
    type DbCategoryType,
    type XtreamPcCategoryLists,
} from '@iptvnator/portal/xtream/data-access';
import { categoriesShownBySwitch } from './french-only-switch';

const TYPES: readonly DbCategoryType[] = ['live', 'movies', 'series'];

/** One list the PC showed: the phone's account, its type, the provider's ids. */
interface ShownList {
    readonly playlistId: string;
    readonly type: DbCategoryType;
    readonly xtreamIds: readonly number[];
}

/** What a switch on the phone did. */
export interface PhoneSwitchShown {
    /** How many hidden categories the PC now shows. */
    readonly count: number;
    /** Some were to show, and the PC did not write them (away, refused). */
    readonly pcAway: boolean;
    /** Hides exactly those again on the PC; true once it wrote all of them. */
    hideAgain(): Promise<boolean>;
}

/**
 * 3R-FR-SEUL-TELEPHONE-F5 (Hugo, 8 Dec 2026 at 22:29: « fait le mtn pour que
 * dufrancais » ; 19:40: « pas encore test sur le telephone »): on a phone its
 * PC feeds, switching "Show French content only" shows the hidden categories
 * the option keeps, as on the PC (C414 A) — the PC's lists are the phone's
 * (19:17, « B »), so the PC writes it, as when the phone's « Gérer les
 * catégories » does. Elsewhere (no PC behind the page) nothing. One switch
 * after the other: each reads what the one before wrote. The data source and
 * the playlists are fetched on a switch only, never with the page.
 */
@Injectable({ providedIn: 'root' })
export class FrenchOnlyPhoneSwitch {
    private readonly injector = inject(Injector);
    private queue: Promise<unknown> = Promise.resolve();

    show(frenchOnly: boolean): Promise<PhoneSwitchShown> {
        return this.inTurn(async () => {
            const shown: ShownList[] = [];
            const lists = await this.pcLists();
            if (!lists) return this.result(shown, false);
            for (const playlistId of await this.accounts()) {
                for (const type of TYPES) {
                    const rows = await lists
                        .read(playlistId, type)
                        .catch(() => null);
                    if (!rows) continue;
                    const xtreamIds = categoriesShownBySwitch(
                        rows,
                        frenchOnly
                    ).map((row) => row.xtreamId);
                    if (xtreamIds.length === 0) continue;
                    // Not written: the PC is away; the next ones would wait
                    // as long for nothing.
                    if (!(await this.write(lists, playlistId, type, xtreamIds)))
                        return this.result(shown, true);
                    shown.push({ playlistId, type, xtreamIds });
                }
            }
            return this.result(shown, false);
        });
    }

    private result(
        shown: readonly ShownList[],
        pcAway: boolean
    ): PhoneSwitchShown {
        return {
            count: shown.reduce((sum, list) => sum + list.xtreamIds.length, 0),
            pcAway,
            hideAgain: () =>
                this.inTurn(async () => {
                    const lists = await this.pcLists();
                    if (!lists) return false;
                    let all = true;
                    for (const list of shown) {
                        const hidden = await lists
                            .save(list.playlistId, list.type, {
                                hide: list.xtreamIds,
                                show: [],
                            })
                            .catch(() => false);
                        all = all && hidden === true;
                    }
                    return all;
                }),
        };
    }

    private async write(
        lists: XtreamPcCategoryLists,
        playlistId: string,
        type: DbCategoryType,
        xtreamIds: readonly number[]
    ): Promise<boolean> {
        const written = await lists
            .save(playlistId, type, { hide: [], show: xtreamIds })
            .catch(() => false);
        return written === true;
    }

    /** The PC's lists, on a page a PC feeds; null anywhere else. */
    private async pcLists(): Promise<XtreamPcCategoryLists | null> {
        try {
            const source = this.injector.get(XTREAM_DATA_SOURCE);
            return (await source.pcCategoryLists?.()) ?? null;
        } catch {
            return null;
        }
    }

    private async accounts(): Promise<string[]> {
        try {
            const all = await firstValueFrom(
                this.injector.get(PlaylistsService).getAllPlaylists()
            );
            return all
                .filter(isXtreamAccountPlaylist)
                .map((playlist) => playlist._id);
        } catch {
            return [];
        }
    }

    private inTurn<T>(run: () => Promise<T>): Promise<T> {
        const next = this.queue.then(run);
        this.queue = next.catch(() => undefined);
        return next;
    }
}
