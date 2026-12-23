import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    XtreamHiddenTitlesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
    TmdbCollectionService,
} from '@iptvnator/services';
import {
    normalizeTitleKeys,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import type { TmdbCollection } from '@iptvnator/shared/tmdb';
import { PORTAL_SHEET_PREFETCH } from '@iptvnator/portal/shared/util';
import { provideXtreamAccounts } from '../other-accounts-similar.testing';
import {
    VodDetailsSagaService,
    sagaNameShown,
} from './vod-details-saga.service';

// Idea 20 (CHOISIES.md:94): « Saga — Star Wars » above « Similaires » on a
// film's sheet — the other films of its TMDB saga, in the order they came
// out, only those this playlist or another account has, as the old sheet
// showed them (MovieDetailPage.tsx:643-650).

const SAGA: TmdbCollection = {
    id: 10,
    name: 'Star Wars - Saga',
    parts: [
        {
            tmdbId: 11,
            title: 'La Guerre des étoiles',
            year: 1977,
            posterUrl: null,
        },
        {
            tmdbId: 1891,
            title: "L'Empire contre-attaque",
            year: 1980,
            posterUrl: 'empire.jpg',
        },
        {
            tmdbId: 1892,
            title: 'Le Retour du Jedi',
            year: 1983,
            posterUrl: null,
        },
        {
            tmdbId: 140607,
            title: 'Le Réveil de la Force',
            year: 2015,
            posterUrl: null,
        },
    ],
};

function info(overrides: Partial<XtreamVodInfo> = {}): XtreamVodInfo {
    return {
        name: 'La Guerre des étoiles',
        tmdb_id: 11,
        tmdb_collection: { id: 10, name: 'Star Wars - Saga' },
        ...overrides,
    } as XtreamVodInfo;
}

function inPortal(title: string, xtreamId: number): CrossPortalSimilarItem {
    return {
        title,
        posterUrl: null,
        year: 1983,
        match: {
            playlistId: 'pl-2',
            playlistName: 'Backup',
            type: 'movie',
            categoryId: 7,
            xtreamId,
        },
    } as CrossPortalSimilarItem;
}

describe('VodDetailsSagaService', () => {
    afterEach(() => localStorage.clear());

    const setUp = (
        options: {
            crossPortal?: CrossPortalSimilarItem[];
            accounts?: string[];
        } = {}
    ) => {
        const getCollection = jest.fn().mockResolvedValue(SAGA);
        const matchRecommendations = jest
            .fn()
            .mockResolvedValue(options.crossPortal ?? []);
        const prefetch = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                VodDetailsSagaService,
                provideXtreamAccounts(
                    ...(options.accounts ?? ['pl-1', 'pl-2'])
                ),
                { provide: PORTAL_SHEET_PREFETCH, useValue: { prefetch } },
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'pl-1' }),
                        vodStreamsPlaylistId: signal('pl-1'),
                        vodStreams: signal([
                            {
                                stream_id: 1,
                                name: 'La Guerre des étoiles',
                                category_id: '5',
                            },
                            {
                                stream_id: 2,
                                name: "L'Empire contre-attaque",
                                category_id: '5',
                            },
                        ]),
                    },
                },
                { provide: TmdbCollectionService, useValue: { getCollection } },
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        isAvailable: true,
                        matchRecommendations,
                        visible: <T>(items: T[]) => items,
                    },
                },
            ],
        });
        const vodInfo = signal<XtreamVodInfo | null>(info());
        const openSimilar = jest.fn();
        const openSimilarInPortals = jest.fn();
        const service = TestBed.inject(VodDetailsSagaService);
        service.bind({
            vodInfo,
            routeContentId: signal(1),
            openSimilar,
            openSimilarInPortals,
        });
        return {
            service,
            vodInfo,
            getCollection,
            matchRecommendations,
            openSimilar,
            openSimilarInPortals,
            prefetch,
        };
    };

    /** The saga's answer, then the other accounts' lookup it starts. */
    const settle = async () => {
        for (let round = 0; round < 3; round += 1) {
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    };

    it("shows the saga's other films this playlist has, then the other accounts', one card per title", async () => {
        const { service, getCollection, matchRecommendations } = setUp({
            crossPortal: [
                // Also in this playlist: its card is the playlist's.
                inPortal("L'Empire contre-attaque", 70),
                inPortal('Le Retour du Jedi', 77),
            ],
        });
        await settle();

        expect(getCollection).toHaveBeenCalledWith({
            id: 10,
            name: 'Star Wars - Saga',
        });
        expect(service.name()).toBe('Star Wars - Saga');
        expect(service.railItems()).toEqual([
            {
                key: 'c2',
                title: "L'Empire contre-attaque",
                posterUrl: 'empire.jpg',
                year: 1980,
            },
            {
                key: 'xpl-2-77',
                title: 'Le Retour du Jedi',
                posterUrl: null,
                year: 1983,
                tooltip: 'Le Retour du Jedi — Backup',
            },
        ]);
        // The open film is not looked for, in order of release.
        expect(matchRecommendations).toHaveBeenLastCalledWith(
            SAGA.parts.slice(1),
            'movie',
            { excludePlaylistId: 'pl-1' }
        );
    });

    it('asks no other account when this one is the only one', async () => {
        const { service, matchRecommendations } = setUp({ accounts: ['pl-1'] });
        await settle();
        expect(matchRecommendations).not.toHaveBeenCalled();
        expect(service.railItems().map((item) => item.key)).toEqual(['c2']);
    });

    // 3R-SIMILAIRES-TITRE-MASQUE-F3, as the old sheet's rows (D1204).
    it('leaves out a film hidden by hand, here and in the other accounts, until it is shown again', async () => {
        const { service, matchRecommendations } = setUp();
        const hidden = TestBed.inject(XtreamHiddenTitlesService);
        const asked = () =>
            matchRecommendations.mock.lastCall?.[0].map(
                (part: { tmdbId: number }) => part.tmdbId
            );
        const film = hidden.hide('vod', "FR - L'Empire contre-attaque (1980)");
        await settle();
        expect(service.railItems()).toEqual([]);
        expect(asked()).toEqual([1892, 140607]);

        if (film) hidden.unhide(film);
        await settle();
        expect(service.railItems().map((item) => item.key)).toEqual(['c2']);
        expect(asked()).toEqual([1891, 1892, 140607]);
    });

    it('names what its row shows, for « Similaires » to leave out (S2-16)', async () => {
        const { service } = setUp({
            crossPortal: [inPortal('Le Retour du Jedi', 77)],
        });
        expect(service.shownInRow().keys.size).toBe(0);
        await settle();

        const shown = service.shownInRow();
        expect([...shown.catalogIds]).toEqual([2]);
        expect([...shown.keys]).toEqual(['c2', 'xpl-2-77']);
        expect([...shown.titles]).toEqual([
            normalizeTitleKeys("L'Empire contre-attaque").exact,
        ]);
    });

    it("does not load again when the sheet's info changes and its saga does not", async () => {
        const { vodInfo, getCollection } = setUp();
        await settle();
        // Enrichment and progress writes replace the info object.
        vodInfo.set(info({ plot: 'Il y a bien longtemps…' }));
        await settle();
        expect(getCollection).toHaveBeenCalledTimes(1);
    });

    it("drops the last film's saga at once, and its late answer never lands", async () => {
        const { service, vodInfo, getCollection } = setUp();
        let answer: (collection: TmdbCollection) => void = () => undefined;
        getCollection.mockReturnValueOnce(
            new Promise<TmdbCollection>((resolve) => (answer = resolve))
        );
        await settle();
        vodInfo.set(
            info({
                name: 'Signal Nine',
                tmdb_id: 99,
                tmdb_collection: undefined,
            })
        );
        await settle();
        expect(service.railItems()).toEqual([]);
        expect(service.name()).toBeNull();

        answer(SAGA);
        await settle();
        expect(service.railItems()).toEqual([]);
        expect(getCollection).toHaveBeenCalledTimes(1);
    });

    it('opens a card in this playlist, or in the account that has it', async () => {
        const { service, openSimilar, openSimilarInPortals } = setUp({
            crossPortal: [inPortal('Le Retour du Jedi', 77)],
        });
        await settle();
        const [local, other] = service.railItems();

        service.open(local);
        expect(openSimilar).toHaveBeenCalledWith(
            expect.objectContaining({ id: 2, categoryId: '5' })
        );
        service.open(other);
        expect(openSimilarInPortals).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'Le Retour du Jedi' })
        );
    });

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): only a film this playlist opens in its own sheet is asked ahead.
    it('asks ahead for the sheet of a saga film this playlist has, and only it', async () => {
        const { service, prefetch } = setUp({
            crossPortal: [inPortal('Le Retour du Jedi', 77)],
        });
        await settle();
        const [local, other] = service.railItems();

        service.prefetch(local, true);
        service.prefetch(other, true);
        service.prefetch({ ...local, key: 'c404' }, false);

        expect(prefetch.mock.calls).toEqual([
            [{ kind: 'vod', id: 2, categoryId: '5' }, true],
        ]);
    });

    it('shows fourteen films at most, as the old row did', async () => {
        const { service, getCollection } = setUp({
            crossPortal: Array.from({ length: 20 }, (_, index) =>
                inPortal(`Épisode ${index + 1}`, 100 + index)
            ),
        });
        getCollection.mockResolvedValue({
            ...SAGA,
            parts: Array.from({ length: 20 }, (_, index) => ({
                tmdbId: 500 + index,
                title: `Épisode ${index + 1}`,
                year: 2000 + index,
                posterUrl: null,
            })),
        });
        await settle();
        expect(service.railItems()).toHaveLength(14);
        expect(service.railItems()[0].title).toBe('Épisode 1');
    });

    it('reads « Même saga » when TMDB gives the saga no name', async () => {
        const { service, getCollection } = setUp();
        getCollection.mockResolvedValue({ ...SAGA, name: null });
        await settle();
        expect(service.name()).toBeNull();
        expect(service.shownName()).toBeNull();
        expect(service.railItems().map((item) => item.key)).toEqual(['c2']);
    });

    // Seen in the exe on 23 Nov 2026: « Saga — Pagnol - Souvenirs d'enfance
    // - Saga ». The row's title already says « Saga — ».
    it("titles the row without TMDB's closing « Saga »", async () => {
        const { service } = setUp();
        await settle();
        expect(service.name()).toBe('Star Wars - Saga');
        expect(service.shownName()).toBe('Star Wars');
    });
});

describe('sagaNameShown', () => {
    it('drops the closing « Saga » or « Collection » set apart by a dash', () => {
        expect(sagaNameShown("Pagnol - Souvenirs d'enfance - Saga")).toBe(
            "Pagnol - Souvenirs d'enfance"
        );
        expect(sagaNameShown('Avengers – Saga')).toBe('Avengers');
        expect(sagaNameShown('Ali G - Saga ')).toBe('Ali G');
        expect(sagaNameShown('The Matrix - Collection')).toBe('The Matrix');
        expect(sagaNameShown('Harry Potter : saga')).toBe('Harry Potter');
    });

    it('keeps any other name whole, and a name that is only the word', () => {
        expect(sagaNameShown('Star Wars')).toBe('Star Wars');
        // A name of its own: « Collection — Harbor Saga » in English.
        expect(sagaNameShown('Harbor Saga')).toBe('Harbor Saga');
        expect(sagaNameShown('Amsterdamned Collection')).toBe(
            'Amsterdamned Collection'
        );
        expect(sagaNameShown('Lasaga')).toBe('Lasaga');
        expect(sagaNameShown('Saga of the Sea')).toBe('Saga of the Sea');
        expect(sagaNameShown('Saga')).toBe('Saga');
        expect(sagaNameShown('  ')).toBeNull();
        expect(sagaNameShown(null)).toBeNull();
    });
});
