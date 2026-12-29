import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHeardFrenchLabels, SettingsStore } from '@iptvnator/services';
import {
    type AuroraCatalog,
    setHeardFrenchLabel,
    titleDisplay,
} from '@iptvnator/shared/interfaces';
import {
    followFrenchBox,
    frenchOnlyBox,
    type PcCatalogOwner,
} from './pc-catalog-language';
import { toPwaCatalogLists } from './pwa-catalog-cache';

/**
 * 3R-DIRECT-FR-TOUJOURS-F5 and 3R-FILMS-SERIES-FR-TOUT-F5 (Hugo, 8 Dec 2026
 * at 14:35 and 14:50): the phone's own « French only » decides what the PC's
 * catalog lists — the PC marks each row by its rule, whatever its own box.
 * Synthetic data only.
 */

const ALSO = 2_000_000_001;

/** A films catalog as the PC now sends it: every row, each marked `fr`. */
function markedFilms(): AuroraCatalog {
    return {
        version: 'v-marked',
        type: 'movie',
        categories: [
            {
                id: ALSO,
                name: 'Aussi en français',
                type: 'movies',
                xtream_id: ALSO,
                fr: 2,
            },
            {
                id: 1,
                name: 'VOD | Action',
                type: 'movies',
                xtream_id: 101,
                fr: 1,
            },
            {
                id: 2,
                name: 'NL | Documentaire',
                type: 'movies',
                xtream_id: 102,
                fr: 0,
            },
        ],
        items: [
            {
                id: 11,
                category_id: 1,
                title: 'Synthetic Film One',
                xtream_id: 11,
                type: 'movie',
                fr: 1,
            },
            {
                id: 12,
                category_id: 1,
                title: 'EN - Synthetic Dubbed',
                xtream_id: 12,
                type: 'movie',
                fr: 0,
            },
            {
                id: 13,
                category_id: 2,
                title: 'NL - Synthetic Ghosts',
                xtream_id: 13,
                type: 'movie',
                fr: 2,
            },
            {
                id: 14,
                category_id: 2,
                title: 'NL - Synthetic Polder',
                xtream_id: 14,
                type: 'movie',
                fr: 0,
            },
        ],
    };
}

const names = (lists: ReturnType<typeof toPwaCatalogLists>) => ({
    categories: lists.categories.map(
        (category) => `${category.category_id} ${category.category_name}`
    ),
    items: lists.items.map((item) => `${item.category_id} ${item.name}`),
});

describe('the PC catalog under the phone’s « French only »', () => {
    let frenchOnly: ReturnType<typeof signal<boolean>>;
    let owner: PcCatalogOwner & {
        clearCacheForPlaylist: jest.Mock;
        reloadOpenCatalogs: jest.Mock;
    };

    beforeEach(() => {
        frenchOnly = signal(true);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: frenchOnly },
                },
            ],
        });
        owner = {
            injector: TestBed.inject(Injector),
            clearCacheForPlaylist: jest.fn(),
            reloadOpenCatalogs: jest.fn(),
        };
    });

    it('ticked: only what the PC’s rule keeps, the heard title under « Aussi en français »', () => {
        expect(names(toPwaCatalogLists(markedFilms(), owner, 'acc-1'))).toEqual(
            {
                categories: [`${ALSO} Aussi en français`, '101 VOD | Action'],
                items: [
                    '101 Synthetic Film One',
                    `${ALSO} NL - Synthetic Ghosts`,
                ],
            }
        );
    });

    it('unticked: every row in its own category, no « Aussi en français »', () => {
        frenchOnly.set(false);
        expect(names(toPwaCatalogLists(markedFilms(), owner, 'acc-1'))).toEqual(
            {
                categories: ['101 VOD | Action', '102 NL | Documentaire'],
                items: [
                    '101 Synthetic Film One',
                    '101 EN - Synthetic Dubbed',
                    '102 NL - Synthetic Ghosts',
                    '102 NL - Synthetic Polder',
                ],
            }
        );
    });

    // Hugo, 20 Dec 2026 at 01:25: heard in French, its French copy listed.
    it('a title left out beside its French copy: out of the ticked lists, kept apart for a favorite, and back unticked', () => {
        const base = markedFilms();
        const films: AuroraCatalog = {
            ...base,
            items: [
                ...base.items,
                {
                    id: 15,
                    category_id: 2,
                    title: 'NL - Synthetic Film One',
                    xtream_id: 15,
                    type: 'movie',
                    fr: 3,
                },
            ],
        };
        const ticked = toPwaCatalogLists(films, owner, 'acc-1');
        expect(names(ticked).items).toEqual([
            '101 Synthetic Film One',
            `${ALSO} NL - Synthetic Ghosts`,
        ]);
        expect(
            ticked.leftOut?.map((item) => `${item.category_id} ${item.name}`)
        ).toEqual([`${ALSO} NL - Synthetic Film One`]);
        expect(
            toPwaCatalogLists(markedFilms(), owner, 'acc-1').leftOut
        ).toBeUndefined();

        frenchOnly.set(false);
        const unticked = toPwaCatalogLists(films, owner, 'acc-1');
        expect(names(unticked).items).toContain('102 NL - Synthetic Film One');
        expect(unticked.leftOut).toBeUndefined();
    });

    // Hugo, 20 Dec 2026 at 01:55: « changer l'étiquette en français ».
    it('the titles heard in French are labelled « FR », ranged or left out, while the box is ticked', () => {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                provideHeardFrenchLabels(),
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: frenchOnly },
                },
            ],
        });
        owner = { ...owner, injector: TestBed.inject(Injector) };
        const label = (title: string) => titleDisplay(title).language;
        const base = markedFilms();
        const films: AuroraCatalog = {
            ...base,
            items: [
                ...base.items,
                {
                    id: 15,
                    category_id: 2,
                    title: 'NL - Synthetic Film One',
                    xtream_id: 15,
                    type: 'movie',
                    fr: 3,
                },
            ],
        };
        try {
            expect(label('NL - Synthetic Ghosts')).toBe('NL');
            // A catalog read for no account's screen says nothing.
            toPwaCatalogLists(films, owner);
            expect(label('NL - Synthetic Ghosts')).toBe('NL');

            toPwaCatalogLists(films, owner, 'acc-1');
            expect(label('NL - Synthetic Ghosts')).toBe('FR');
            expect(label('NL - Synthetic Film One')).toBe('FR');
            expect(label('NL - Synthetic Polder')).toBe('NL');
            expect(label('EN - Synthetic Dubbed')).toBe('EN');

            frenchOnly.set(false);
            toPwaCatalogLists(films, owner, 'acc-1');
            expect(label('NL - Synthetic Ghosts')).toBe('NL');
        } finally {
            setHeardFrenchLabel(null);
        }
    });

    it('without its data source (no box to read): as ticked, the setting’s default', () => {
        expect(names(toPwaCatalogLists(markedFilms())).items).toEqual([
            '101 Synthetic Film One',
            `${ALSO} NL - Synthetic Ghosts`,
        ]);
    });

    it('an empty catalog (an account with no channel yet) lists nothing, without failing', () => {
        const empty: AuroraCatalog = {
            version: 'v-empty',
            type: 'live',
            categories: [],
            items: [],
        };
        expect(names(toPwaCatalogLists(empty, owner, 'acc-1'))).toEqual({
            categories: [],
            items: [],
        });
    });

    it('a data source without the account: as ticked, and nothing to list again', () => {
        frenchOnly.set(false);
        expect(names(toPwaCatalogLists(markedFilms(), owner)).items).toEqual([
            '101 Synthetic Film One',
            `${ALSO} NL - Synthetic Ghosts`,
        ]);
        frenchOnly.set(true);
        TestBed.tick();
        expect(owner.clearCacheForPlaylist).not.toHaveBeenCalled();
    });

    it('a series heard in French goes under the series’ « Aussi en français », never the films’', () => {
        const series: AuroraCatalog = {
            ...markedFilms(),
            type: 'series',
            categories: [
                {
                    id: 2_000_000_002,
                    name: 'Aussi en français',
                    type: 'series',
                    xtream_id: 2_000_000_002,
                    fr: 2,
                },
                {
                    id: 2,
                    name: 'NL | Drama',
                    type: 'series',
                    xtream_id: 102,
                    fr: 0,
                },
            ],
            items: [
                {
                    id: 13,
                    category_id: 2,
                    title: 'NL - Synthetic Serie',
                    xtream_id: 13,
                    type: 'series',
                    fr: 2,
                },
            ],
        };
        expect(names(toPwaCatalogLists(series, owner, 'acc-1'))).toEqual({
            categories: ['2000000002 Aussi en français'],
            items: ['2000000002 NL - Synthetic Serie'],
        });
    });

    it('a live channel is never moved, whatever its mark', () => {
        const live: AuroraCatalog = {
            version: 'v-live',
            type: 'live',
            categories: [
                {
                    id: 5,
                    name: 'EU | FRANCE',
                    type: 'live',
                    xtream_id: 201,
                    fr: 1,
                },
            ],
            items: [
                {
                    id: 21,
                    category_id: 5,
                    title: 'FR: Synthetic Info',
                    xtream_id: 21,
                    type: 'live',
                    fr: 2,
                },
            ],
        };
        expect(names(toPwaCatalogLists(live, owner, 'acc-1')).items).toEqual([
            '201 FR: Synthetic Info',
        ]);
    });

    it('a catalog of an older PC, unmarked, is listed as it came, whatever the box', () => {
        frenchOnly.set(true);
        const old: AuroraCatalog = {
            version: 'v-old',
            type: 'live',
            categories: [
                { id: 5, name: 'DE | SPORT', type: 'live', xtream_id: 202 },
            ],
            items: [
                {
                    id: 22,
                    category_id: 5,
                    title: 'DE: Synthetic Sport',
                    xtream_id: 22,
                    type: 'live',
                },
            ],
        };
        expect(names(toPwaCatalogLists(old, owner, 'acc-1'))).toEqual({
            categories: ['202 DE | SPORT'],
            items: ['202 DE: Synthetic Sport'],
        });
        // Nothing to list again later: no box was read.
        frenchOnly.set(false);
        TestBed.tick();
        expect(owner.clearCacheForPlaylist).not.toHaveBeenCalled();
    });

    it('the box changed: each account listed forgets its lists and its open screens read them again, once', () => {
        toPwaCatalogLists(markedFilms(), owner, 'acc-1');
        toPwaCatalogLists({ ...markedFilms(), type: 'series' }, owner, 'acc-1');
        // 3.38: its channels come from the provider: it keeps the PC's way. An
        // account of the provider's alone has its own.
        const relist = jest.fn();
        expect(followFrenchBox(owner, 'acc-1', 'provider', relist)).toBe(true);
        expect(followFrenchBox(owner, 'acc-2', 'provider', relist)).toBe(true);
        TestBed.tick();
        // Listing alone asks nothing again.
        expect(owner.clearCacheForPlaylist).not.toHaveBeenCalled();

        frenchOnly.set(false);
        TestBed.tick();
        expect(owner.clearCacheForPlaylist.mock.calls).toEqual([['acc-1']]);
        expect(owner.reloadOpenCatalogs.mock.calls).toEqual([['acc-1']]);
        expect(relist.mock.calls).toEqual([['acc-2']]);

        // The same value again changes nothing.
        frenchOnly.set(false);
        TestBed.tick();
        expect(owner.reloadOpenCatalogs).toHaveBeenCalledTimes(1);

        frenchOnly.set(true);
        TestBed.tick();
        expect(owner.reloadOpenCatalogs).toHaveBeenCalledTimes(2);
    });
});

// 3R-TEL-ACCUEIL-TMDB-F5: the box as the phone's title matcher reads it.
describe('frenchOnlyBox', () => {
    it('is ticked unless the setting says no, even without it', () => {
        expect(frenchOnlyBox({})).toBe(true);
        expect(frenchOnlyBox({ showFrenchContentOnly: () => undefined })).toBe(
            true
        );
        expect(frenchOnlyBox({ showFrenchContentOnly: () => true })).toBe(true);
        expect(frenchOnlyBox({ showFrenchContentOnly: () => false })).toBe(
            false
        );
    });
});
