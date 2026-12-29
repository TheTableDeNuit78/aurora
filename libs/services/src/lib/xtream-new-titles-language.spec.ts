import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    XtreamCatalogUpdateOutcome,
    XtreamCatalogUpdateTypeOutcome,
} from '@iptvnator/shared/interfaces';
import { DatabaseService } from './database-electron.service';
import { SettingsStore } from './settings-store.service';
import {
    XtreamNewTitlesLanguage,
    xtreamNewTitlesLanguageRule,
    type XtreamNewTitleRow,
    type XtreamNewTitleShown,
} from './xtream-new-titles-language';

/**
 * C372 (Hugo, 5 Dec 2026 at 22:19: « si loption francaisest coche que les
 * films francophone si pas coche tout les films/series »).
 *
 * The account « a »: films in « FILMS FR » (40, shown), « VOD - SPORT [EN] »
 * (41, foreign: the database leaves it out), « VF CACHÉE » (42, hidden by
 * him), « EN SERIES » shown again by hand (43, the database lists it).
 */
const SHOWN_MOVIES = [{ id: 40 }, { id: 43 }];
const ALL_MOVIES = [
    { id: 40, hidden: false },
    { id: 41, hidden: false },
    { id: 42, hidden: true },
    { id: 43, hidden: false },
];

function rowOf(xtreamId: number, categoryId: number, title: string) {
    return {
        id: xtreamId * 10,
        xtream_id: xtreamId,
        category_id: categoryId,
        title,
    };
}

const ROWS: Record<number, ReturnType<typeof rowOf>> = {
    1: rowOf(1, 40, 'Allen (2026)'),
    // A name that says no language: only its category hides it.
    2: rowOf(2, 41, 'Catch du vendredi soir'),
    3: rowOf(3, 40, 'EN - Heat (1995)'),
    4: rowOf(4, 42, 'Le Dîner de cons'),
    5: rowOf(5, 43, 'Les Bronzés'),
    6: rowOf(6, 40, 'EN - Heard Again'),
};

/** The same account, nothing hidden by him. */
const NOTHING_HIDDEN = ALL_MOVIES.map((category) => ({
    ...category,
    hidden: false,
}));

function database(heard: string | null = null, all = ALL_MOVIES) {
    return {
        getXtreamCategories: jest.fn(async (_id: string, type: string) =>
            type === 'movies' ? SHOWN_MOVIES : []
        ),
        getAllXtreamCategories: jest.fn(async (_id: string, type: string) =>
            type === 'movies' ? all : []
        ),
        getAppState: jest.fn(async (key: string): Promise<string | null> =>
            key === 'aurora:heard-french:a' ? heard : null
        ),
        getContentByXtreamId: jest.fn(async (id: number) => ROWS[id] ?? null),
        getContentByXtreamIds: jest.fn(async (ids: readonly number[]) =>
            ids.map((id) => ROWS[id] ?? null)
        ),
    };
}

/**
 * « movie:6 » heard in French under its own title; « movie:3 » under another;
 * « movie:4 » too, but in the category he hid.
 */
const HEARD = JSON.stringify({
    'movie:6': { f: true, v: 'french', n: 'EN - Heard Again', t: 2 },
    'movie:3': { f: true, v: 'french', n: 'EN - Heat (1990)', t: 2 },
    'movie:4': { f: true, v: 'french', n: 'Le Dîner de cons', t: 2 },
});

function outcome(
    movies: number[],
    series: number[] = []
): XtreamCatalogUpdateOutcome {
    const type = (kind: 'movie' | 'series', ids: number[]) =>
        ({
            type: kind,
            downloaded: true,
            success: true,
            applied: true,
            added: ids.length,
            addedIds: ids,
            updated: 0,
            removed: 0,
            categoriesAdded: 0,
            categoriesRenamed: 0,
            categoriesRemoved: 0,
        }) as XtreamCatalogUpdateTypeOutcome;
    return { types: [type('movie', movies), type('series', series)] };
}

describe('xtreamNewTitlesLanguageRule (C372)', () => {
    // « Français seul » on, a category hidden: never null.
    const judge = async (heard: string | null = null) =>
        (await xtreamNewTitlesLanguageRule(
            database(heard),
            'a'
        )) as XtreamNewTitleShown;
    const film = (id: number): XtreamNewTitleRow => ROWS[id];

    it('keeps what Films shows: a French title in a shown category, and a category shown again by hand', async () => {
        const shown = await judge();
        expect(shown('movie', film(1))).toBe(true);
        expect(shown('movie', film(5))).toBe(true);
    });

    it('leaves out a foreign category and a foreign title', async () => {
        const shown = await judge();
        expect(shown('movie', film(2))).toBe(false);
        expect(shown('movie', film(3))).toBe(false);
    });

    it('keeps a title heard in French under the same title, never under another', async () => {
        const shown = await judge(HEARD);
        expect(shown('movie', film(6))).toBe(true);
        expect(shown('movie', film(3))).toBe(false);
        expect(shown('series', film(6))).toBe(false);
    });

    it('a category he hid himself never shows, a French title or one heard in French, as in the catalog (C372 B)', async () => {
        expect((await judge())('movie', film(4))).toBe(false);
        expect((await judge(HEARD))('movie', film(4))).toBe(false);
    });

    it('« Français seul » off: only his hidden categories leave, the language is not read', async () => {
        const db = database(HEARD);
        const shown = (await xtreamNewTitlesLanguageRule(
            db,
            'a',
            false
        )) as XtreamNewTitleShown;
        expect(shown('movie', film(4))).toBe(false);
        expect(shown('movie', film(2))).toBe(true);
        expect(shown('movie', film(3))).toBe(true);
        expect(db.getXtreamCategories).not.toHaveBeenCalled();
        expect(db.getAppState).not.toHaveBeenCalled();
    });

    it('« Français seul » off and nothing hidden: no rule, every title', async () => {
        expect(
            await xtreamNewTitlesLanguageRule(
                database(null, NOTHING_HIDDEN),
                'a',
                false
            )
        ).toBeNull();
    });

    it('categories unread: the title alone decides, never a blank page', async () => {
        const db = database();
        db.getXtreamCategories.mockRejectedValue(new Error('locked'));
        const shown = (await xtreamNewTitlesLanguageRule(
            db,
            'a'
        )) as XtreamNewTitleShown;
        expect(shown('movie', film(2))).toBe(true);
        expect(shown('movie', film(3))).toBe(false);
    });
});

// Hugo, 20 Dec 2026 at 01:25: « NL - Heat » heard in French beside « FR -
// Heat » is the same film twice; the new titles follow the catalog.
describe('a new title heard in French that has its French copy', () => {
    function withCopy(xtreamId: number, title: string) {
        const db = database(HEARD);
        const rows: Record<string, string> = {
            'aurora:heard-french:a': HEARD,
            'aurora:heard-french-copies:a': JSON.stringify({
                'movie:6': { n: 'EN - Heard Again', c: [[xtreamId, title]] },
            }),
        };
        db.getAppState.mockImplementation(async (key) => rows[key] ?? null);
        return db;
    }
    const keeps = async (
        db: ReturnType<typeof database>,
        among?: { movies: number[]; series: number[] }
    ) =>
        (await xtreamNewTitlesLanguageRule(db, 'a', true, among))?.(
            'movie',
            ROWS[6]
        );

    it('is left out while the copy is there and shown', async () => {
        expect(await keeps(database(HEARD))).toBe(true);
        expect(await keeps(withCopy(1, 'Allen (2026)'))).toBe(false);
    });

    it('is back once the copy is renamed, gone, or in a category he hid', async () => {
        expect(await keeps(withCopy(1, 'Allen (1990)'))).toBe(true);
        expect(await keeps(withCopy(99, 'Allen (2026)'))).toBe(true);
        expect(await keeps(withCopy(4, 'Le Dîner de cons'))).toBe(true);
    });

    it('looks up the copies of the titles asked about only, and the message counts without it', async () => {
        const db = withCopy(1, 'Allen (2026)');
        await keeps(db, { movies: [1], series: [6] });
        expect(db.getContentByXtreamId).not.toHaveBeenCalled();
        expect(await keeps(db, { movies: [6], series: [] })).toBe(false);
        expect(db.getContentByXtreamId).toHaveBeenCalledTimes(1);

        TestBed.configureTestingModule({
            providers: [
                { provide: DatabaseService, useValue: db },
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: signal(true) },
                },
            ],
        });
        expect(
            await TestBed.inject(XtreamNewTitlesLanguage).count(
                'a',
                outcome([1, 6])
            )
        ).toEqual({ movies: 1, series: 0 });
        TestBed.resetTestingModule();
    });
});

describe('XtreamNewTitlesLanguage (C372)', () => {
    let db: ReturnType<typeof database>;
    const frenchOnly = signal(true);

    function language(all = ALL_MOVIES) {
        db = database(null, all);
        TestBed.configureTestingModule({
            providers: [
                { provide: DatabaseService, useValue: db },
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: frenchOnly },
                },
            ],
        });
        return TestBed.inject(XtreamNewTitlesLanguage);
    }

    afterEach(() => {
        TestBed.resetTestingModule();
        frenchOnly.set(true);
    });

    it('« Français seul » on: the message counts only what the page will show — five English wrestling shows say nothing', async () => {
        const service = language();
        // 1 and 5; 2 and 3 another language, 4 in the category he hid.
        expect(await service.count('a', outcome([1, 2, 3, 4, 5]))).toEqual({
            movies: 2,
            series: 0,
        });
        // One request per kind, never one per title.
        expect(db.getContentByXtreamIds.mock.calls).toEqual([
            [[1, 2, 3, 4, 5], 'a', 'movie'],
            [[], 'a', 'series'],
        ]);
        expect(db.getContentByXtreamId).not.toHaveBeenCalled();
        expect(await service.count('a', outcome([2, 3]))).toEqual({
            movies: 0,
            series: 0,
        });
        // A title the database cannot give is not shown, so not counted.
        expect(await service.count('a', outcome([1, 99]))).toEqual({
            movies: 1,
            series: 0,
        });
    });

    it('« Français seul » off: every language counts, not the category he hid (C372 B)', async () => {
        frenchOnly.set(false);
        const service = language();
        expect(await service.count('a', outcome([1, 2, 3, 4]))).toEqual({
            movies: 3,
            series: 0,
        });
        expect(db.getXtreamCategories).not.toHaveBeenCalled();
    });

    it('« Français seul » off and nothing hidden: every title counts, no title read', async () => {
        frenchOnly.set(false);
        const service = language(NOTHING_HIDDEN);
        expect(await service.count('a', outcome([1, 2, 3], [7]))).toEqual({
            movies: 3,
            series: 1,
        });
        expect(await service.rule('a')).toBeNull();
        expect(db.getContentByXtreamIds).not.toHaveBeenCalled();
        expect(db.getXtreamCategories).not.toHaveBeenCalled();
    });

    it('says another thing once « Français seul » or a category changed', () => {
        const service = language();
        const said = [service.follows()];
        frenchOnly.set(false);
        said.push(service.follows());
        Object.assign(db, { visibilityWrites: 1 });
        said.push(service.follows());
        expect(new Set(said).size).toBe(3);
    });

    it('an update without the titles ids counts as before, nothing read', async () => {
        const service = language();
        const old = outcome([]);
        Object.assign(old.types[0], { added: 4, addedIds: undefined });
        expect(await service.count('a', old)).toEqual({ movies: 4, series: 0 });
        expect(db.getContentByXtreamIds).not.toHaveBeenCalled();
    });
});
