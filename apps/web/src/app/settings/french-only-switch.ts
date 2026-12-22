import { inject, Injectable, Injector } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
    isForeignLanguageCategory,
    isXtreamAccountPlaylist,
} from '@iptvnator/shared/interfaces';
import { DatabaseService, PlaylistsService } from '@iptvnator/services';

/** What the switch reads of a stored category. */
export interface SwitchCategoryRow {
    readonly id: number;
    readonly name: string | null | undefined;
    readonly hidden: boolean | number;
}

/**
 * C414 A (3R-FR-SEUL-DEFAUTS-F5; Hugo, 8 Dec 2026 at 21:12: « si j'active ou
 * si je desactive ca montre ou se cache et je cache jamais de categori »):
 * the hidden categories a switch of "Show French content only" shows again.
 * Ticked, every one the option keeps on screen — French, or naming no
 * language; one of another language stays as it is. Unticked, every one:
 * all the languages. A stored 1 is hidden, as the categories dialog reads it.
 * The phone's rows, read from its PC, carry the provider's id instead.
 */
export function categoriesShownBySwitch<
    T extends Pick<SwitchCategoryRow, 'name' | 'hidden'>,
>(
    rows: readonly T[],
    frenchOnly: boolean
): T[] {
    return rows.filter(
        (row) =>
            Boolean(row.hidden) &&
            (!frenchOnly || !isForeignLanguageCategory(row.name))
    );
}

const TYPES = ['live', 'movies', 'series'] as const;

/**
 * Runs the switch on every Xtream account of the PC (the option is one for
 * all of them), in one write that the backup carries to the other PCs as a
 * hand-made change (explicit). Its « Annuler » puts back exactly the
 * categories it showed. The settings page builds it with its form, but it
 * only works on a switch: the playlists and the database are fetched then,
 * so opening the page builds neither (nor their IndexedDB store).
 */
@Injectable({ providedIn: 'root' })
export class FrenchOnlySwitchService {
    private readonly injector = inject(Injector);

    /**
     * Shows them; resolves the ids shown. Nothing to show, an unread list or
     * a refused write: none, and nothing moved.
     */
    async show(frenchOnly: boolean): Promise<number[]> {
        try {
            const db = this.injector.get(DatabaseService);
            const all = await firstValueFrom(
                this.injector.get(PlaylistsService).getAllPlaylists()
            );
            const ids: number[] = [];
            for (const playlist of all.filter(isXtreamAccountPlaylist)) {
                for (const type of TYPES) {
                    const rows = await db.getAllXtreamCategories(
                        playlist._id,
                        type
                    );
                    for (const row of categoriesShownBySwitch(
                        rows,
                        frenchOnly
                    )) {
                        ids.push(row.id);
                    }
                }
            }
            if (ids.length === 0) return [];
            const saved = await db.updateCategoryVisibility(
                ids,
                false,
                true
            );
            return saved === true ? ids : [];
        } catch {
            return [];
        }
    }

    /** « Annuler »: hides them again. Resolves whether it was written. */
    async hideAgain(ids: readonly number[]): Promise<boolean> {
        if (ids.length === 0) return true;
        try {
            const db = this.injector.get(DatabaseService);
            return (
                (await db.updateCategoryVisibility([...ids], true, true)) ===
                true
            );
        } catch {
            return false;
        }
    }
}
