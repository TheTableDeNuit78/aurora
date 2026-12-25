import { inject, Injectable } from '@angular/core';
import {
    HEARD_FRENCH_COPIES_PREFIX,
    HEARD_FRENCH_PREFIX,
    heardAsFrench,
    heardFrenchKey,
    isAlsoInFrenchCategory,
    isForeignLanguageTitle,
    parseHeardFrench,
    parseHeardFrenchCopies,
    type XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';
import { DatabaseService } from './database-electron.service';
import { SettingsStore } from './settings-store.service';
import {
    countXtreamNewTitles,
    type XtreamNewTitles,
} from './xtream-new-titles';
import {
    xtreamNewTitleIds,
    type XtreamNewTitleIds,
} from './xtream-new-titles-list';

/**
 * C372 (Hugo, 5 Dec 2026 at 22:19: « si loption francaisest coche que les
 * films francophone si pas coche tout les films/series »; his go at 22:20).
 * The new titles' message and the « Nouveautés » page follow « Français
 * seul »: on, only the titles the catalog shows count and show; off, all of
 * them. Before, « 5 nouveaux films » could be five English wrestling shows
 * that Films hides.
 *
 * The catalog's own rule (`frenchContentCondition` in the database worker),
 * never a copy of it: a category is foreign when the database neither hides
 * it nor lists it among those it shows (`getXtreamCategories` leaves out the
 * foreign ones but those shown again by hand); a title passes when neither
 * its category nor its name is foreign, or when the listening heard it in
 * French — the same app-state row, the same title (`HeardFrenchTitles`). A
 * title heard whose French copy the catalog shows is left out, as there
 * (`heard-french-left-out.ts`, Hugo, 20 Dec 2026 at 01:25). A
 * category he hid himself never counts nor shows, « Français seul » on or
 * off (C372 B; Hugo, 22:37: « B et go »): the catalog's `hidden = 0`. The
 * list kept keeps every title: shown again, its new titles come back.
 */

/** A new title's row, as the database gives it. */
export interface XtreamNewTitleRow {
    readonly xtream_id: number;
    readonly category_id: number;
    readonly title: string;
}

export type XtreamNewTitleKind = 'movie' | 'series';

/** Does the catalog show this title? */
export type XtreamNewTitleShown = (
    type: XtreamNewTitleKind,
    row: XtreamNewTitleRow
) => boolean;

/** What the rule reads of the database (`DatabaseService`). */
export interface XtreamNewTitlesLanguageSource {
    /** The categories the catalog shows. */
    getXtreamCategories(
        playlistId: string,
        type: 'live' | 'movies' | 'series'
    ): Promise<readonly { id: number }[]>;
    /** Every category, with its « hidden ». */
    getAllXtreamCategories(
        playlistId: string,
        type: 'live' | 'movies' | 'series'
    ): Promise<readonly { id: number; hidden: boolean }[]>;
    getAppState(key: string): Promise<string | null>;
    getContentByXtreamId(
        xtreamId: number,
        playlistId: string,
        contentType: XtreamNewTitleKind
    ): Promise<XtreamNewTitleRow | null>;
}

/** One account's categories he hid himself, and those of another language. */
interface CategoryIds {
    readonly hidden: ReadonlySet<number>;
    readonly foreign: ReadonlySet<number>;
}

/**
 * Hidden: `hidden` in the database. Foreign: neither hidden nor among those
 * the database shows (it leaves them out with « Français seul » on, but those
 * shown again by hand). Only the hidden ones read when « Français seul » is
 * off. None when unread: never a blank page.
 */
async function categoryIds(
    db: XtreamNewTitlesLanguageSource,
    playlistId: string,
    type: 'movies' | 'series',
    frenchOnly: boolean
): Promise<CategoryIds> {
    const hidden = new Set<number>();
    const foreign = new Set<number>();
    try {
        const [all, shown] = await Promise.all([
            db.getAllXtreamCategories(playlistId, type),
            frenchOnly ? db.getXtreamCategories(playlistId, type) : null,
        ]);
        const visible = new Set((shown ?? []).map((category) => category.id));
        for (const category of all) {
            if (category.hidden) hidden.add(category.id);
            else if (shown && !visible.has(category.id))
                foreign.add(category.id);
        }
        return { hidden, foreign };
    } catch {
        return { hidden: new Set(), foreign: new Set() };
    }
}

/**
 * The titles heard in French (`heard`: their key → their title) that have a
 * French copy there now, under its name, in a category he did not hide. Only
 * the titles asked about (`among`) are looked up.
 */
async function leftOutBesideFrenchCopy(
    db: XtreamNewTitlesLanguageSource,
    playlistId: string,
    heard: ReadonlyMap<string, string>,
    hiddenOf: (type: XtreamNewTitleKind) => ReadonlySet<number>,
    among: XtreamNewTitleIds | undefined
): Promise<ReadonlySet<string>> {
    const leftOut = new Set<string>();
    if (heard.size === 0) return leftOut;
    const raw = await db
        .getAppState(`${HEARD_FRENCH_COPIES_PREFIX}${playlistId}`)
        .catch(() => null);
    const asked = among && {
        movie: new Set(among.movies),
        series: new Set(among.series),
    };
    await Promise.all(
        Object.entries(parseHeardFrenchCopies(raw)).map(
            async ([key, { n, c }]) => {
                const [type, id] = key.split(':') as [
                    XtreamNewTitleKind,
                    string,
                ];
                if (heard.get(key) !== n) return;
                if (asked && !asked[type].has(Number(id))) return;
                for (const [copyId, title] of c) {
                    const copy = await db
                        .getContentByXtreamId(copyId, playlistId, type)
                        .catch(() => null);
                    if (
                        copy?.title === title &&
                        !hiddenOf(type).has(copy.category_id)
                    ) {
                        leftOut.add(key);
                        return;
                    }
                }
            }
        )
    );
    return leftOut;
}

/**
 * The catalog's rule for one account's titles. A category he hid himself
 * never shows, as in the catalog, even a title heard in French (C372 B, Hugo,
 * 22:37: « B et go »); « Français seul » on, the language too. Null when it
 * keeps every title: « Français seul » off and no category hidden. `among`:
 * the titles that will be asked about, when they are known.
 */
export async function xtreamNewTitlesLanguageRule(
    db: XtreamNewTitlesLanguageSource,
    playlistId: string,
    frenchOnly = true,
    among?: XtreamNewTitleIds
): Promise<XtreamNewTitleShown | null> {
    const [heardRaw, movies, series] = await Promise.all([
        frenchOnly
            ? db
                  .getAppState(`${HEARD_FRENCH_PREFIX}${playlistId}`)
                  .catch(() => null)
            : null,
        categoryIds(db, playlistId, 'movies', frenchOnly),
        categoryIds(db, playlistId, 'series', frenchOnly),
    ]);
    const hiddenOf = (type: XtreamNewTitleKind) =>
        (type === 'movie' ? movies : series).hidden;
    if (!frenchOnly) {
        if (movies.hidden.size + series.hidden.size === 0) return null;
        return (type, row) => !hiddenOf(type).has(row.category_id);
    }
    const heard = new Map<string, string>();
    for (const [key, entry] of Object.entries(parseHeardFrench(heardRaw)))
        if (heardAsFrench(entry)) heard.set(key, entry.n);
    const leftOut = await leftOutBesideFrenchCopy(
        db,
        playlistId,
        heard,
        hiddenOf,
        among
    );
    const isHeard = (type: XtreamNewTitleKind, row: XtreamNewTitleRow) => {
        const key = heardFrenchKey(type, Number(row.xtream_id));
        return heard.get(key) === row.title && !leftOut.has(key);
    };
    return (type, row) =>
        !hiddenOf(type).has(row.category_id) &&
        (isHeard(type, row) ||
            isAlsoInFrenchCategory(type, row.category_id) ||
            (!(type === 'movie' ? movies : series).foreign.has(
                row.category_id
            ) &&
                !isForeignLanguageTitle(row.title)));
}

/** « Français seul », his hidden categories and the database, for the message and the page. */
@Injectable({ providedIn: 'root' })
export class XtreamNewTitlesLanguage {
    private readonly db = inject(DatabaseService);
    private readonly settings = inject(SettingsStore);

    /** What the rule follows now: another answer, and it may leave out other titles. */
    follows(): string {
        return `${this.frenchOnly()}|${this.db.visibilityWrites}`;
    }

    /** Null when every new title shows: « Français seul » off, nothing hidden. */
    async rule(
        playlistId: string,
        among?: XtreamNewTitleIds
    ): Promise<XtreamNewTitleShown | null> {
        return xtreamNewTitlesLanguageRule(
            this.db,
            playlistId,
            this.frenchOnly(),
            among
        );
    }

    /**
     * What the message says for one account's update: the titles the page
     * will show. Each title is read once, only when the rule may leave one
     * out; one the database cannot give is not shown, so not counted. An
     * update without the titles' ids counts as before.
     */
    async count(
        playlistId: string,
        outcome: XtreamCatalogUpdateOutcome
    ): Promise<XtreamNewTitles> {
        const all = countXtreamNewTitles(outcome);
        const ids = xtreamNewTitleIds(outcome);
        if (ids.movies.length + ids.series.length === 0) return all;
        const shown = await this.rule(playlistId, ids);
        if (!shown) return all;
        const kept = async (
            list: readonly number[],
            type: XtreamNewTitleKind
        ): Promise<number> => {
            const rows = await this.db.getContentByXtreamIds(
                list,
                playlistId,
                type
            );
            return rows.filter((row) => row !== null && shown(type, row))
                .length;
        };
        const [movies, series] = await Promise.all([
            kept(ids.movies, 'movie'),
            kept(ids.series, 'series'),
        ]);
        return { movies, series };
    }

    private frenchOnly(): boolean {
        return this.settings.showFrenchContentOnly?.() !== false;
    }
}
