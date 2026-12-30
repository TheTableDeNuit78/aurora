import {
    computed,
    EnvironmentInjector,
    Injector,
    type Provider,
    type Signal,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    XtreamHiddenTitlesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    DownloadsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import type {
    PortalAddedItem,
    XtreamSerieItem,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import { PicturesKept } from '@iptvnator/ui/components';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import { DASHBOARD_HERO_SCREEN_PIXELS } from '../rails/dashboard-hero-image-decoder';
import { DashboardHeroShownTitles } from '../rails/dashboard-hero-sources';
import {
    dashboardHeroItemKey,
    type DashboardHeroSource,
} from '../rails/dashboard-hero-slides.utils';
import {
    DASHBOARD_HERO_STILL_MAKER,
    DashboardHeroStills,
} from '../rails/dashboard-hero-still';
import { DashboardHeroTmdbService } from '../rails/dashboard-hero-tmdb.service';
import { CatalogHeroAhead } from './catalog-hero-ahead';
import {
    CATALOG_HERO_READ,
    CATALOG_HERO_TITLES,
    CatalogHeroSources,
    pickCatalogHeroSources,
} from './catalog-hero-sources';

function film(
    id: number,
    playlistId: string,
    artwork: 'poster' | 'backdrop' | 'none' = 'poster'
): PortalAddedItem {
    return {
        id,
        title: `Film ${id}`,
        type: 'movie',
        source: 'xtream',
        playlist_id: playlistId,
        category_id: '1',
        xtream_id: 100 + id,
        poster_url:
            artwork === 'poster' ? `https://img.example.test/${id}.jpg` : '',
        backdrop_url:
            artwork === 'backdrop' ? `https://img.example.test/${id}w.jpg` : '',
        added_at: `2026-11-${String(20 - id).padStart(2, '0')}`,
    };
}

const titles = (sources: readonly DashboardHeroSource[]) =>
    sources.map((source) => source.item.title);

/** A film of the account's store, as the provider lists it. */
function storeFilm(id: number, added: string): XtreamVodStream {
    return {
        num: id,
        name: `Film ${id}`,
        stream_type: 'movie',
        stream_id: id,
        stream_icon: `https://img.example.test/${id}.jpg`,
        added,
        category_id: '1',
        custom_sid: '',
        direct_source: '',
        rating: 0,
        rating_5based: 0,
        container_extension: 'mkv',
    };
}

/** A series of the account's store, as the provider lists it. */
function storeSerie(id: number, lastModified: string): XtreamSerieItem {
    return {
        num: id,
        name: `Serie ${id}`,
        series_id: id,
        cover: `https://img.example.test/s${id}.jpg`,
        plot: '',
        cast: '',
        director: '',
        genre: '',
        releaseDate: '',
        last_modified: lastModified,
        rating: '',
        rating_5based: 0,
        backdrop_path: [],
        youtube_trailer: '',
        episode_run_time: '',
        category_id: 2,
    };
}

/** The account's store, as much of it as the showcase may read. */
type StoreLists = Pick<
    InstanceType<typeof XtreamStore>,
    | 'vodStreams'
    | 'vodStreamsPlaylistId'
    | 'serialStreams'
    | 'serialStreamsPlaylistId'
    | 'getVisibleContentByType'
>;
/** The grid's list of a type, as the store gives it. */
type GridList = ReturnType<StoreLists['getVisibleContentByType']>;

// The old Aurora's Films showcase: this account's newest films, five of them
// (`VITRINE_TITRES`), others than the home page's (D286).
describe('pickCatalogHeroSources', () => {
    it("features this account's newest five films, newest first", () => {
        const items = [1, 2, 3, 4, 5, 6, 7].map((id) => film(id, 'p1'));

        const picked = pickCatalogHeroSources(items, 'p1', new Set());

        expect(picked.every((source) => source.kind === 'added')).toBe(true);
        expect(titles(picked)).toEqual([
            'Film 1',
            'Film 2',
            'Film 3',
            'Film 4',
            'Film 5',
        ]);
    });

    it("leaves other accounts' films out", () => {
        const items = [film(1, 'p2'), film(2, 'p1'), film(3, 'p2')];

        expect(titles(pickCatalogHeroSources(items, 'p1', new Set()))).toEqual([
            'Film 2',
        ]);
    });

    it('puts films with an image first, a wide one counting', () => {
        const items = [
            film(1, 'p1', 'none'),
            film(2, 'p1', 'backdrop'),
            film(3, 'p1'),
        ];

        expect(titles(pickCatalogHeroSources(items, 'p1', new Set()))).toEqual([
            'Film 2',
            'Film 3',
            'Film 1',
        ]);
    });

    it("takes the home page's titles only to fill the five", () => {
        const items = [1, 2, 3, 4, 5, 6].map((id) => film(id, 'p1'));
        const home = new Set([dashboardHeroItemKey(items[0])]);

        expect(titles(pickCatalogHeroSources(items, 'p1', home))).toEqual([
            'Film 2',
            'Film 3',
            'Film 4',
            'Film 5',
            'Film 6',
        ]);
        expect(
            titles(pickCatalogHeroSources(items.slice(0, 3), 'p1', home))
        ).toEqual(['Film 2', 'Film 3', 'Film 1']);
    });
});

describe('CatalogHeroSources', () => {
    let read: jest.Mock;
    /** The app downloads (Electron). */
    const downloads = signal(true);
    /** The desktop app, with its catalogue database. */
    let electron = true;
    const runtime: Pick<
        RuntimeCapabilitiesService,
        'supportsPortalActivityStorage'
    > = {
        get supportsPortalActivityStorage() {
            return electron;
        },
    };
    const vodStreams = signal<XtreamVodStream[]>([]);
    const vodStreamsPlaylistId = signal<string | null>(null);
    const serialStreams = signal<XtreamSerieItem[]>([]);
    const serialStreamsPlaylistId = signal<string | null>(null);
    /** The films the fake grid hides (« French only » on the phone). */
    const gridHides = signal<ReadonlySet<number>>(new Set());
    /** Each time one of the store's lists is read. */
    let storeReads = 0;
    const counted = <T>(list: Signal<T>): Signal<T> =>
        computed(() => {
            storeReads++;
            return list();
        });
    const store: StoreLists = {
        vodStreams: counted(vodStreams),
        vodStreamsPlaylistId: counted(vodStreamsPlaylistId),
        serialStreams: counted(serialStreams),
        serialStreamsPlaylistId: counted(serialStreamsPlaylistId),
        getVisibleContentByType: counted(
            computed<GridList>(() => {
                const hidden = gridHides();
                const films = vodStreams().filter(
                    (row) => !hidden.has(row.stream_id)
                );
                const shown = hidden.size > 0 ? films : vodStreams();
                return (type) =>
                    (type === 'series'
                        ? serialStreams()
                        : shown) as unknown as ReturnType<GridList>;
            })
        ),
    };

    /** The page opened again: its own reader, the app's memory kept. */
    function openAgain(contentType: 'vod' | 'series' = 'vod') {
        const sources = Injector.create({
            providers: [{ provide: CatalogHeroSources }],
            parent: TestBed.inject(EnvironmentInjector),
        }).get(CatalogHeroSources);
        sources.contentType.set(contentType);
        sources.playlistId.set('p1');
        return sources;
    }

    function create(more: Provider[] = []): CatalogHeroSources {
        TestBed.configureTestingModule({
            providers: [
                CatalogHeroSources,
                {
                    provide: DashboardDataService,
                    useValue: { getGlobalRecentlyAddedItems: read },
                },
                {
                    provide: DownloadsService,
                    useValue: { isAvailable: downloads },
                },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: XtreamStore, useValue: store },
                ...more,
            ],
        });
        return TestBed.inject(CatalogHeroSources);
    }

    async function settleRead() {
        TestBed.tick();
        for (let i = 0; i < 4; i++) await Promise.resolve();
    }

    beforeEach(() => {
        read = jest.fn();
        downloads.set(true);
        electron = true;
        vodStreams.set([]);
        vodStreamsPlaylistId.set(null);
        serialStreams.set([]);
        serialStreamsPlaylistId.set(null);
        gridHides.set(new Set());
        storeReads = 0;
    });

    // T-CATALOGUE-A: the desktop app reads its database as before, and only it.
    it('reads the database in the desktop app, never the store', async () => {
        vodStreams.set([storeFilm(9, '900')]);
        vodStreamsPlaylistId.set('p1');
        read.mockResolvedValue([film(1, 'p1')]);
        const sources = create();
        sources.playlistId.set('p1');
        await settleRead();

        expect(read).toHaveBeenCalled();
        expect(storeReads).toBe(0);
        expect(titles(sources.sources())).toEqual(['Film 1']);
    });

    // T-CATALOGUE-A (Hugo, 7 Dec 2026 at 19:53, #2170: « fait les autres
    // ecrans de telephone »): the catalogue database is the desktop app's
    // only; on the phone, the account's store holds its whole catalogue.
    describe('off the desktop app (the phone)', () => {
        beforeEach(() => {
            electron = false;
        });

        it("takes the titles from the account's store, the newest first, never the database", async () => {
            vodStreams.set([
                storeFilm(1, '100'),
                storeFilm(3, '300'),
                storeFilm(2, '200'),
            ]);
            vodStreamsPlaylistId.set('p1');
            const sources = create();
            sources.playlistId.set('p1');
            await settleRead();

            expect(sources.loading()).toBe(false);
            expect(titles(sources.sources())).toEqual([
                'Film 3',
                'Film 2',
                'Film 1',
            ]);
            expect(sources.sources()[0].item.playlist_id).toBe('p1');
            expect(read).not.toHaveBeenCalled();

            // The grid's next page: the same titles, the slides stay.
            const shown = sources.sources();
            sources.revision.set(40);
            await settleRead();
            expect(sources.sources()).toBe(shown);
        });

        // 3R-TEL-LANGUE-CONTENU-F5: the grid's list, as the page shows it —
        // « French only » applied on the phone: what it hides (a « DE - … »)
        // never heads the showcase.
        it('takes only what the grid shows: a title it hides never heads the showcase', async () => {
            vodStreams.set([
                storeFilm(1, '100'),
                storeFilm(3, '300'),
                storeFilm(2, '200'),
            ]);
            vodStreamsPlaylistId.set('p1');
            gridHides.set(new Set([3]));
            const sources = create();
            sources.playlistId.set('p1');
            await settleRead();

            expect(titles(sources.sources())).toEqual(['Film 2', 'Film 1']);
        });

        it("never takes the titles of another account's store", async () => {
            vodStreams.set([storeFilm(1, '100')]);
            vodStreamsPlaylistId.set('p2');
            const sources = create();
            sources.playlistId.set('p1');
            await settleRead();

            expect(sources.loading()).toBe(false);
            expect(sources.sources()).toEqual([]);
            expect(read).not.toHaveBeenCalled();
        });

        it('shows nothing until the catalogue arrives, then its titles', async () => {
            const sources = create();
            sources.playlistId.set('p1');
            await settleRead();
            expect(sources.loading()).toBe(false);
            expect(sources.sources()).toEqual([]);

            vodStreams.set([storeFilm(1, '100')]);
            vodStreamsPlaylistId.set('p1');
            // The page's list of cards changed with the store.
            sources.revision.set(1);
            await settleRead();

            expect(titles(sources.sources())).toEqual(['Film 1']);
        });

        // 3R-TEL-FILMS-SAUT-IMPORT-F5 (10 Dec 2026): while the account is
        // imported its store is empty — the showcase showed nothing, then its
        // whole height at once (90 px, then 480 px, every row pushed down).
        // It keeps its skeleton instead, until the cards the import brought
        // are read: never « nothing » in between.
        it('keeps loading while the account imports, until the cards it brought are read', async () => {
            const sources = create();
            sources.importing.set(true);
            sources.playlistId.set('p1');
            await settleRead();
            expect(sources.sources()).toEqual([]);
            expect(sources.loading()).toBe(true);

            // The import ends and its cards arrive in the same tick, before
            // the showcase has read them.
            vodStreams.set([storeFilm(1, '100')]);
            vodStreamsPlaylistId.set('p1');
            sources.importing.set(false);
            sources.revision.set(1);
            expect(sources.loading()).toBe(true);

            await settleRead();
            expect(sources.loading()).toBe(false);
            expect(titles(sources.sources())).toEqual(['Film 1']);
        });

        it('stops loading once an import ends with nothing to feature', async () => {
            const sources = create();
            sources.importing.set(true);
            sources.playlistId.set('p1');
            await settleRead();
            expect(sources.loading()).toBe(true);

            sources.importing.set(false);
            sources.revision.set(1);
            await settleRead();
            expect(sources.loading()).toBe(false);
            expect(sources.sources()).toEqual([]);
        });

        it('never loads again over the titles it shows, whatever the page loads', async () => {
            vodStreams.set([storeFilm(1, '100')]);
            vodStreamsPlaylistId.set('p1');
            const sources = create();
            sources.playlistId.set('p1');
            await settleRead();
            expect(sources.loading()).toBe(false);

            // The account refreshed, the grid's next page on its way.
            sources.importing.set(true);
            sources.revision.set(1);
            expect(sources.loading()).toBe(false);
        });

        it("takes Series' titles from the store's series", async () => {
            vodStreams.set([storeFilm(1, '900')]);
            vodStreamsPlaylistId.set('p1');
            serialStreams.set([storeSerie(5, '100')]);
            serialStreamsPlaylistId.set('p1');
            const sources = create();
            sources.contentType.set('series');
            sources.playlistId.set('p1');
            await settleRead();

            expect(titles(sources.sources())).toEqual(['Serie 5']);
            expect(sources.sources()[0].item).toMatchObject({
                type: 'series',
                xtream_id: 5,
                poster_url: 'https://img.example.test/s5.jpg',
            });
        });
    });

    // The old Films showcase's download round: films, in the desktop app.
    it('offers the download round for films, where the app downloads', () => {
        const sources = create();
        expect(sources.offersDownload()).toBe(true);

        sources.contentType.set('series');
        expect(sources.offersDownload()).toBe(false);

        sources.contentType.set('vod');
        downloads.set(false);
        expect(sources.offersDownload()).toBe(false);
    });

    it('reads the newest films once the account is known, and loads until then', async () => {
        read.mockResolvedValue([film(1, 'p2'), film(2, 'p1')]);
        const sources = create();
        TestBed.tick();
        expect(read).not.toHaveBeenCalled();
        expect(sources.loading()).toBe(true);

        sources.playlistId.set('p1');
        TestBed.tick();
        expect(read).toHaveBeenCalledWith('vod', CATALOG_HERO_READ);
        await Promise.resolve();
        await Promise.resolve();

        expect(sources.loading()).toBe(false);
        expect(titles(sources.sources())).toEqual(['Film 2']);
    });

    // 3R-TEL-FILMS-SAUT-IMPORT-F5: the desktop app's database is read empty
    // while the account imports, too — loading until the read after it.
    it('keeps loading while the account imports, until the read after it answers', async () => {
        let answer: (items: PortalAddedItem[]) => void = () => undefined;
        read.mockResolvedValueOnce([]).mockReturnValueOnce(
            new Promise<PortalAddedItem[]>((resolve) => (answer = resolve))
        );
        const sources = create();
        sources.importing.set(true);
        sources.playlistId.set('p1');
        await settleRead();
        expect(sources.loading()).toBe(true);

        sources.importing.set(false);
        sources.revision.set(1);
        await settleRead();
        expect(read).toHaveBeenCalledTimes(2);
        expect(sources.loading()).toBe(true);

        answer([film(1, 'p1')]);
        await settleRead();
        expect(sources.loading()).toBe(false);
        expect(titles(sources.sources())).toEqual(['Film 1']);
    });

    it("keeps away from the titles the home page's showcase features", async () => {
        const home = [film(1, 'p1'), film(2, 'p1')];
        read.mockResolvedValue(home);
        const sources = create();
        TestBed.inject(DashboardHeroShownTitles).keys.set(
            new Set([dashboardHeroItemKey(home[0])])
        );
        sources.playlistId.set('p1');
        TestBed.tick();
        await Promise.resolve();
        await Promise.resolve();

        expect(titles(sources.sources())).toEqual(['Film 2', 'Film 1']);
    });

    // C73 B (Hugo, 18 Nov 2026 at 20:05): a title hidden by hand leaves the
    // showcase as it leaves the grid — the old one did (`MoviesPage.tsx:154`).
    it('leaves out the titles hidden by hand from its screen, at once', async () => {
        localStorage.clear();
        try {
            read.mockResolvedValue([film(1, 'p1'), film(2, 'p1')]);
            const sources = create();
            const hidden = TestBed.inject(XtreamHiddenTitlesService);
            hidden.hide('series', 'Film 2');
            sources.playlistId.set('p1');
            TestBed.tick();
            await Promise.resolve();
            await Promise.resolve();
            expect(titles(sources.sources())).toEqual(['Film 1', 'Film 2']);

            hidden.hide('vod', 'FILM 1');
            expect(titles(sources.sources())).toEqual(['Film 2']);
            expect(read).toHaveBeenCalledTimes(1);
        } finally {
            localStorage.clear();
        }
    });

    it('shows nothing rather than failing when the database cannot answer', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* expected */
        });
        read.mockRejectedValue(new Error('database closed'));
        const sources = create();
        sources.playlistId.set('p1');
        TestBed.tick();
        await Promise.resolve();
        await Promise.resolve();

        expect(sources.loading()).toBe(false);
        expect(sources.sources()).toEqual([]);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it('never shows the films of an account left before they arrived', async () => {
        let answerFirst: (items: PortalAddedItem[]) => void = () => undefined;
        read.mockReturnValueOnce(
            new Promise<PortalAddedItem[]>((resolve) => (answerFirst = resolve))
        ).mockResolvedValueOnce([film(3, 'p2')]);
        const sources = create();
        sources.playlistId.set('p1');
        TestBed.tick();
        sources.playlistId.set('p2');
        TestBed.tick();
        await Promise.resolve();
        await Promise.resolve();
        answerFirst([film(1, 'p1')]);
        await Promise.resolve();
        await Promise.resolve();

        expect(titles(sources.sources())).toEqual(['Film 3']);
    });

    // 3R-TEL-FILMS-SAUT-IMPORT-F5 (Stryker, 10 Dec 2026): another account
    // with the same `revision` — the read the first one answered says nothing
    // of the second: its skeleton until its own titles are read.
    it('loads again for another account until its own read answers', async () => {
        let answerSecond: (items: PortalAddedItem[]) => void = () => undefined;
        read.mockResolvedValueOnce([film(1, 'p1')]).mockReturnValueOnce(
            new Promise<PortalAddedItem[]>(
                (resolve) => (answerSecond = resolve)
            )
        );
        const sources = create();
        sources.playlistId.set('p1');
        await settleRead();
        expect(sources.loading()).toBe(false);

        sources.playlistId.set('p2');
        await settleRead();
        expect(read).toHaveBeenCalledTimes(2);
        expect(sources.loading()).toBe(true);

        answerSecond([film(3, 'p2')]);
        await settleRead();
        expect(sources.loading()).toBe(false);
        expect(titles(sources.sources())).toEqual(['Film 3']);
    });

    // The lock of 5-FILMS-REVENU-GRANDE-IMAGE-DES-LA-1RE-IMAGE-F4: each visit
    // started from a skeleton and waited for the database.
    it('opens again on the titles it showed, before the database, which has the last word', async () => {
        const answers: ((items: PortalAddedItem[] | Error) => void)[] = [];
        read.mockImplementation(
            () =>
                new Promise<PortalAddedItem[]>((resolve, reject) =>
                    answers.push((items) =>
                        items instanceof Error ? reject(items) : resolve(items)
                    )
                )
        );
        const answer = async (items: PortalAddedItem[] | Error) => {
            answers.pop()?.(items);
            await settleRead();
        };
        const first = create();
        first.playlistId.set('p1');
        await settleRead();
        expect(first.loading()).toBe(true);
        await answer([film(1, 'p1'), film(2, 'p1')]);

        // The same titles read again: nothing is drawn again.
        const back = openAgain();
        await settleRead();
        expect(read).toHaveBeenCalledTimes(2);
        expect(back.loading()).toBe(false);
        const shown = back.sources();
        expect(titles(shown)).toEqual(['Film 1', 'Film 2']);
        await answer([film(1, 'p1'), film(2, 'p1')]);
        expect(back.sources()).toBe(shown);

        // Others since: the database's; and Series never shows Films'.
        const later = openAgain();
        await settleRead();
        await answer([film(3, 'p1')]);
        expect(titles(later.sources())).toEqual(['Film 3']);
        const series = openAgain('series');
        await settleRead();
        expect(series.loading()).toBe(true);
        await answer([]);

        // A read that fails leaves the titles on screen.
        const warn = jest.spyOn(console, 'warn').mockImplementation();
        const failed = openAgain();
        await settleRead();
        await answer(new Error('database closed'));
        expect(titles(failed.sources())).toEqual(['Film 3']);
        warn.mockRestore();

        // A category hidden while a read runs, then its answer: what was
        // asked before is not shown again.
        const hiding = openAgain();
        await settleRead();
        TestBed.inject(DatabaseService).visibilityWrites += 1;
        await answer([film(3, 'p1')]);
        expect(titles(hiding.sources())).toEqual(['Film 3']);
        const hidden = openAgain();
        await settleRead();
        expect(hidden.loading()).toBe(true);
        expect(hidden.sources()).toEqual([]);
    });

    // The lock of 5-FILMS-VITRINE-PRETE-AVANT-LE-CLIC-F8: its titles, TMDB's
    // answers, then its images were all asked for by the click.
    describe('made ready before its tab is clicked', () => {
        const wide = (id: number, size = 'original') =>
            `https://image.tmdb.org/t/p/${size}/${id}.jpg`;
        let extras: jest.Mock;
        /** The images asked for, in order; each answers at once. */
        let loaded: Set<string>;
        /** Drawn away from the page, for the first frame of a visit. */
        let draw: jest.Mock;
        /** The one image that does not load. */
        let broken: string | null;

        function ahead(): CatalogHeroAhead {
            create([
                { provide: DASHBOARD_HERO_SCREEN_PIXELS, useValue: 2560 },
                {
                    provide: DashboardHeroTmdbService,
                    useValue: { getExtrasAhead: extras },
                },
                { provide: DASHBOARD_HERO_STILL_MAKER, useValue: draw },
            ]);
            return TestBed.inject(CatalogHeroAhead);
        }

        beforeEach(() => {
            localStorage.clear();
            read.mockResolvedValue(
                [1, 2, 3, 4, 5, 6, 7, 8].map((id) => film(id, 'p1'))
            );
            extras = jest.fn(async ({ id }: PortalAddedItem) => ({
                textlessBackdropUrl: wide(Number(id), 'w1280'),
                backdropUrl: wide(90 + Number(id), 'w1280'),
            }));
            loaded = new Set();
            broken = null;
            draw = jest.fn(async () => document.createElement('canvas'));
            const make = document.createElement.bind(document);
            jest.spyOn(document, 'createElement').mockImplementation(
                (tag: string) => {
                    const element = make(tag);
                    if (element instanceof HTMLImageElement) {
                        Object.defineProperty(element, 'src', {
                            set: (url: string) => {
                                loaded.add(url);
                                queueMicrotask(() =>
                                    element.dispatchEvent(
                                        new Event(
                                            url === broken ? 'error' : 'load'
                                        )
                                    )
                                );
                            },
                        });
                    }
                    return element;
                }
            );
        });

        afterEach(() => {
            jest.restoreAllMocks();
            localStorage.clear();
        });

        it('opens its first visit on its titles, their five wide images loaded', async () => {
            const hero = ahead();
            let revision: number | null = 7;
            jest.spyOn(
                TestBed.inject(DatabaseService),
                'getCatalogRevision'
            ).mockImplementation(async () => revision);
            TestBed.inject(XtreamHiddenTitlesService).hide('vod', 'Film 1');
            // No wide image: its place goes to the next, as on the page.
            extras.mockResolvedValueOnce(null);
            await hero.prepare('p1', 'vod', () => true);

            const five = [3, 4, 5, 6, 7].map((id) => wide(id));
            expect([...loaded]).toEqual(five);
            const kept = TestBed.inject(PicturesKept);
            expect(five.every((url) => kept.of('vod').has(url))).toBe(true);
            expect(kept.of('series').size).toBe(0);
            // The lock of 5-FILMS-1ER-CLIC-PROFIL-NEUF-F7: the first one is
            // drawn too, that one alone, as wide as its slow zoom needs.
            expect(draw.mock.calls).toEqual([[five[0], 2714]]);
            await settleRead();
            const stills = TestBed.inject(DashboardHeroStills);
            expect([...stills.all().keys()]).toEqual([five[0]]);

            // 5-AVANCE-REFAITE-A-CHAQUE-PAGE-F1: every page opened prepares
            // it again; the database is read again only once it changed, or
            // while nobody can tell (null).
            const reads = async (now: number | null) => {
                revision = now;
                read.mockClear();
                await hero.prepare('p1', 'vod', () => true);
                return read.mock.calls.length;
            };
            expect(await reads(7)).toBe(0);
            expect(await reads(8)).toBe(1);
            expect(await reads(8)).toBe(0);
            expect(await reads(null)).toBe(1);
            expect(await reads(null)).toBe(1);
            expect(await reads(8)).toBe(1);
            // A category hidden since: what was kept is not to be shown.
            TestBed.inject(DatabaseService).visibilityWrites += 1;
            expect(await reads(8)).toBe(1);

            // The click: the database has not answered yet.
            read.mockReturnValue(new Promise(() => undefined));
            const page = openAgain();
            await settleRead();
            expect(page.loading()).toBe(false);
            expect(titles(page.sources())[0]).toBe('Film 2');
            const series = openAgain('series');
            await settleRead();
            expect(series.loading()).toBe(true);
        });

        it('asks for nothing more once clicked, nor for an image beside a video', async () => {
            const hero = ahead();
            await hero.prepare('p1', 'vod', () => extras.mock.calls.length < 2);
            expect(extras).toHaveBeenCalledTimes(2);
            expect([...loaded]).toEqual([wide(1)]);

            loaded.clear();
            const player = document.createElement('video');
            document.body.append(player);
            try {
                await hero.prepare('p1', 'series', () => true);
            } finally {
                player.remove();
            }
            expect(extras).toHaveBeenCalledTimes(2 + CATALOG_HERO_TITLES);
            expect(loaded.size).toBe(0);

            // The player drawn ahead (`player-rehearsal.ts`) plays nothing:
            // an image left out for it would be the click's to load.
            const box = document.createElement('div');
            box.dataset['rehearsal'] = '';
            box.append(player);
            document.body.append(box);
            try {
                await hero.prepare('p1', 'series', () => true);
            } finally {
                box.remove();
            }
            expect(loaded.size).toBe(CATALOG_HERO_TITLES);
            // Films' and Series' first is the same here: drawn once.
            expect(draw.mock.calls.map(([url]) => url)).toEqual([wide(1)]);
        });

        it('draws no first image that did not load', async () => {
            broken = wide(1);
            await ahead().prepare('p1', 'vod', () => true);
            expect(loaded.size).toBe(CATALOG_HERO_TITLES);
            expect(draw).not.toHaveBeenCalled();
        });
    });

    // Measured in the e2e (17 Nov 2026): an account just added is still being
    // written to the database when Films first opens; the first read finds
    // nothing, and the showcase stayed empty.
    describe('when the catalogue changes', () => {
        const five = [1, 2, 3, 4, 5].map((id) => film(id, 'p1'));

        async function settle() {
            TestBed.tick();
            for (let i = 0; i < 4; i++) await Promise.resolve();
        }

        it('reads again while it lacks some of its five titles', async () => {
            read.mockResolvedValueOnce([]).mockResolvedValueOnce(five);
            const sources = create();
            sources.playlistId.set('p1');
            await settle();
            expect(sources.sources()).toEqual([]);

            sources.revision.set(320);
            await settle();

            expect(read).toHaveBeenCalledTimes(2);
            expect(sources.sources()).toHaveLength(CATALOG_HERO_TITLES);
        });

        // The grid loading its next pages must not restart the slides.
        it('changes nothing on screen when a read brings the same titles', async () => {
            // Each read answers a list of its own, as the database does.
            read.mockImplementation(() =>
                Promise.resolve(five.map((item) => ({ ...item })))
            );
            const sources = create();
            sources.playlistId.set('p1');
            await settle();
            const shown = sources.sources();

            sources.revision.set(40);
            await settle();
            sources.revision.set(80);
            await settle();

            expect(read).toHaveBeenCalledTimes(3);
            expect(sources.sources()).toBe(shown);
        });

        // The database read leaves hidden categories out (e2e search.e2e.ts,
        // 18 Nov 2026): a film of a category hidden while Films is open went
        // on rotating in the showcase.
        it('takes out the films of a category hidden meanwhile', async () => {
            const six = [...five, film(6, 'p1')];
            read.mockResolvedValueOnce(six).mockResolvedValueOnce(six.slice(1));
            const sources = create();
            sources.playlistId.set('p1');
            await settle();
            expect(titles(sources.sources())).toContain('Film 1');

            sources.revision.set(2);
            await settle();

            expect(titles(sources.sources())).toEqual([
                'Film 2',
                'Film 3',
                'Film 4',
                'Film 5',
                'Film 6',
            ]);
        });

        it('keeps the titles it has on screen while it reads again, or if that read fails', async () => {
            const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
                /* expected */
            });
            let answer: (items: PortalAddedItem[]) => void = () => undefined;
            read.mockResolvedValueOnce([film(1, 'p1')])
                .mockReturnValueOnce(
                    new Promise<PortalAddedItem[]>(
                        (resolve) => (answer = resolve)
                    )
                )
                .mockRejectedValueOnce(new Error('database closed'));
            const sources = create();
            sources.playlistId.set('p1');
            await settle();

            sources.revision.set(1);
            await settle();
            // No skeleton, no blank: the slide stays while the read runs.
            expect(sources.loading()).toBe(false);
            expect(titles(sources.sources())).toEqual(['Film 1']);
            answer([film(2, 'p1'), film(1, 'p1')]);
            await settle();
            expect(titles(sources.sources())).toEqual(['Film 2', 'Film 1']);

            sources.revision.set(2);
            await settle();
            expect(titles(sources.sources())).toEqual(['Film 2', 'Film 1']);
            warn.mockRestore();
        });

        it('takes only the answer of its latest read', async () => {
            let answerFirst: (items: PortalAddedItem[]) => void = () =>
                undefined;
            read.mockReturnValueOnce(
                new Promise<PortalAddedItem[]>(
                    (resolve) => (answerFirst = resolve)
                )
            ).mockResolvedValueOnce(five);
            const sources = create();
            sources.playlistId.set('p1');
            await settle();
            sources.revision.set(1);
            await settle();
            answerFirst([]);
            await settle();

            expect(sources.sources()).toHaveLength(CATALOG_HERO_TITLES);
        });
    });
});
