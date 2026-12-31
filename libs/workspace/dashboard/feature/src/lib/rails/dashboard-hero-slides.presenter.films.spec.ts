import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { PortalAddedItem } from '@iptvnator/shared/interfaces';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import {
    dashboardHeroItemKey,
    type DashboardHeroSource,
} from './dashboard-hero-slides.utils';
import { DashboardHeroSlidesPresenter } from './dashboard-hero-slides.presenter';
import { DashboardHeroShownTitles } from './dashboard-hero-sources';
import {
    DASHBOARD_HERO_STILL_MAKER,
    DashboardHeroStills,
} from './dashboard-hero-still';
import {
    addedItems,
    create,
    decodeImage,
    favoriteFilm,
    favorites,
    favoritesLoading,
    film,
    getExtras,
    import1,
    recentItems,
    recentLoading,
    remember,
    resetHeroSlidesPresenterState,
    series,
    setDecodeImage,
    show,
    tmdbAnswers,
    tmdbEnabled,
} from './dashboard-hero-slides.presenter.spec-helpers';

// The showcase of a page that gives it its own titles, split from
// dashboard-hero-slides.presenter.spec.ts (the home page's) to keep each
// file readable; same names, same fakes.
describe('DashboardHeroSlidesPresenter', () => {
    beforeEach(resetHeroSlidesPresenterState);

    afterEach(() => {
        jest.useRealTimers();
    });

    // The old Aurora's Films opened on the home page's showcase, with its own
    // titles (Hugo, 17 Nov 2026 at 13:22: "films on garde comme l'ancien
    // avec la vitrine").
    describe('with titles a page gives it (Films)', () => {
        const filmsOwn = (
            sources: DashboardHeroSource[],
            loading = false
        ): {
            sources: ReturnType<typeof signal<DashboardHeroSource[]>>;
            loading: ReturnType<typeof signal<boolean>>;
        } => ({ sources: signal(sources), loading: signal(loading) });

        it('features those titles, not the home page’s', () => {
            const own = filmsOwn([{ kind: 'added', item: import1 }]);
            const presenter = create(1024, own);

            expect(
                presenter.slides().map((slide) => [slide.kind, slide.title])
            ).toEqual([['added', 'Parallel Stories']]);
        });

        // The old Films showcase's third round (`.heroRond`): it opens the
        // film's page, which starts its own download on arrival.
        it('gives each film its download round where Films offers it, never on the home page', () => {
            const titles: DashboardHeroSource[] = [
                { kind: 'added', item: import1 },
                { kind: 'added', item: show(2) },
            ];
            const offersDownload = signal(true);
            const presenter = create(1024, {
                ...filmsOwn(titles),
                offersDownload,
            });

            const [movie, other] = presenter.slides();
            expect(movie.download).toEqual({
                labelKey: 'WORKSPACE.DASHBOARD.HERO_DOWNLOAD',
                icon: 'download',
                link: ['/added', '5'],
                state: { added: true, downloadOnArrival: true },
                testId: 'dashboard-hero-download',
            });
            // A series downloads episode by episode, from its own page.
            expect(other.download).toBeNull();

            offersDownload.set(false);
            expect(presenter.slides()[0].download).toBeNull();
        });

        it('offers no download round where the page does not say it does', () => {
            const presenter = create(
                1024,
                filmsOwn([{ kind: 'added', item: import1 }])
            );
            expect(presenter.slides()[0].download).toBeNull();
        });

        it('offers no download round on the home page', () => {
            expect(
                create()
                    .slides()
                    .map((slide) => slide.download)
            ).toEqual([null, null, null]);
        });

        it('keeps its skeleton while those titles load, and only then', () => {
            // The home page's sources still loading do not hold it.
            recentLoading.set(true);
            favoritesLoading.set(true);
            const own = filmsOwn([], true);
            const presenter = create(1024, own);
            expect(presenter.loading()).toBe(true);

            own.loading.set(false);
            expect(presenter.loading()).toBe(false);
            expect(presenter.slides()).toEqual([]);
        });

        it('does not take the home page’s place in the titles Films avoids', () => {
            create(1024, filmsOwn([{ kind: 'added', item: import1 }]));
            TestBed.tick();

            expect(TestBed.inject(DashboardHeroShownTitles).keys().size).toBe(
                0
            );
        });

        it('tells Films which titles the home page features', () => {
            create();
            TestBed.tick();

            expect([
                ...TestBed.inject(DashboardHeroShownTitles).keys(),
            ]).toEqual(
                [import1, series, favoriteFilm].map((item) =>
                    dashboardHeroItemKey(item)
                )
            );
        });

        const noWide = (id: number): PortalAddedItem => ({
            ...film(id),
            backdrop_url: undefined,
            poster_url: `https://images.example.test/poster-${id}.jpg`,
        });
        const added = (items: PortalAddedItem[]): DashboardHeroSource[] =>
            items.map((item) => ({ kind: 'added', item }));

        it('gives the place of a film with no wide image to the next, five at most, as the home page does', () => {
            const presenter = create(
                1024,
                filmsOwn(
                    added([
                        noWide(1),
                        film(2),
                        film(3),
                        noWide(4),
                        film(5),
                        film(6),
                        film(7),
                        film(8),
                    ])
                )
            );

            expect(presenter.slides().map((slide) => slide.title)).toEqual([
                'Film 2',
                'Film 3',
                'Film 5',
                'Film 6',
                'Film 7',
            ]);
        });

        it('shows the posters when none of its films has a wide image', () => {
            const presenter = create(
                1024,
                filmsOwn(added([noWide(1), noWide(2)]))
            );

            expect(presenter.slides().map((slide) => slide.title)).toEqual([
                'Film 1',
                'Film 2',
            ]);
        });

        it('never features a channel, even one a page gives it', () => {
            const presenter = create(
                1024,
                filmsOwn([
                    { kind: 'added', item: { ...film(1), type: 'live' } },
                    { kind: 'added', item: film(2) },
                ])
            );

            expect(presenter.slides().map((slide) => slide.title)).toEqual([
                'Film 2',
            ]);
        });

        it('leaves the launch draw to the home page: what Films shows does not sit out the next launch', () => {
            create(1024, filmsOwn(added([film(1), film(2)])));
            TestBed.tick();

            expect(remember).not.toHaveBeenCalled();
        });

        // #11 (27 Nov 2026): Series' first card 426 → 550 ms once the newest
        // titles carried their provider's backdrop (`ee605f10d`): its
        // `original` decoded in the frames that drew the grid. Films and
        // Series decode each wide image apart, before a slide shows it.
        describe('each wide image decoded apart first (#11)', () => {
            const pending = () => {
                const done: Record<string, () => void> = {};
                const failed: Record<string, () => void> = {};
                setDecodeImage(
                    jest.fn(
                        (url: string) =>
                            new Promise<void>((resolve, reject) => {
                                done[url] = resolve;
                                failed[url] = () => reject(new Error('404'));
                            })
                    )
                );
                return { done, failed };
            };
            const settle = async () => {
                await Promise.resolve();
                await Promise.resolve();
            };
            const wide = (id: number): PortalAddedItem => ({
                ...film(id),
                backdrop_url: `https://images.example.test/wide-${id}.jpg`,
            });

            it('shows no slide with a wide image before it is decoded, then shows it', async () => {
                const { done } = pending();
                const presenter = create(
                    1024,
                    filmsOwn(added([film(1), film(2)])),
                    true
                );
                TestBed.tick();

                expect(decodeImage.mock.calls.map(([url]) => url)).toEqual([
                    import1.backdrop_url,
                ]);
                // Still decoding: its place is kept, off screen, under the
                // skeleton — never a poster, never a blank in its place.
                expect(presenter.slides()).toEqual([]);
                expect(presenter.loading()).toBe(true);

                done[import1.backdrop_url as string]();
                await settle();
                expect(
                    presenter
                        .slides()
                        .map((slide) => [
                            slide.title,
                            slide.backdropUrl,
                            slide.backdropSource,
                        ])
                ).toEqual([
                    ['Film 1', import1.backdrop_url, 'backdrop'],
                    ['Film 2', import1.backdrop_url, 'backdrop'],
                ]);
                expect(presenter.loading()).toBe(false);
            });

            it('gives the place of a title whose wide image fails to decode to the next', async () => {
                const { done, failed } = pending();
                const presenter = create(
                    1024,
                    filmsOwn(added([wide(1), wide(2), wide(3)])),
                    true
                );
                TestBed.tick();

                failed['https://images.example.test/wide-1.jpg']();
                done['https://images.example.test/wide-2.jpg']();
                await settle();
                TestBed.tick();
                done['https://images.example.test/wide-3.jpg']?.();
                await settle();

                expect(presenter.slides().map((slide) => slide.title)).toEqual([
                    'Film 2',
                    'Film 3',
                ]);
            });

            // DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7: Films' showcase
            // stayed empty, the Internet back.
            it('decodes again, the network back, the images its absence broke', async () => {
                const onLine = jest.spyOn(navigator, 'onLine', 'get');
                const network = (there: boolean) => {
                    onLine.mockReturnValue(there);
                    window.dispatchEvent(
                        new Event(there ? 'online' : 'offline')
                    );
                    TestBed.tick();
                };
                const { done, failed } = pending();
                const urls = [1, 2].map((id) => wide(id).backdrop_url ?? '');
                const presenter = create(
                    1024,
                    filmsOwn(added([wide(1), wide(2)])),
                    true
                );
                TestBed.tick();

                network(false);
                for (const url of urls) failed[url]();
                await settle();
                TestBed.tick();
                expect(presenter.slides()).toEqual([]);
                expect(decodeImage).toHaveBeenCalledTimes(2);

                network(true);
                expect(decodeImage).toHaveBeenCalledTimes(4);
                for (const url of urls) done[url]();
                await settle();
                expect(
                    presenter.slides().map((slide) => slide.backdropUrl)
                ).toEqual(urls);
                onLine.mockRestore();
            });

            // 5-FILMS-VITRINE-VIGNETTES-SAUTENT-F6: the row grew by one
            // thumbnail at each image, and jumped (22 Dec 2026).
            it('keeps in the thumbnails’ row the place of each title whose image is on its way', async () => {
                const { done } = pending();
                const presenter = create(
                    1024,
                    filmsOwn(added([wide(1), wide(2), wide(3)])),
                    true
                );
                TestBed.tick();

                done['https://images.example.test/wide-2.jpg']();
                await settle();
                expect(presenter.slides().map((slide) => slide.title)).toEqual([
                    'Film 2',
                ]);
                expect(presenter.thumbnails()).toEqual({
                    waiting: [0, 2],
                    order: [1],
                    // A provider's image has no small rendition to draw.
                    ahead: [],
                });

                done['https://images.example.test/wide-3.jpg']();
                await settle();
                expect(presenter.thumbnails()).toEqual({
                    waiting: [0],
                    order: [1, 2],
                    ahead: [],
                });

                done['https://images.example.test/wide-1.jpg']();
                await settle();
                expect(presenter.slides()).toHaveLength(3);
                expect(presenter.thumbnails()).toEqual({
                    waiting: [],
                    order: [],
                    ahead: [],
                });
            });

            it('decodes TMDB’s wide image with text apart too, when the provider has none', async () => {
                const { done } = pending();
                tmdbEnabled.set(true);
                getExtras.mockResolvedValue({
                    backdropUrl: 'https://tmdb/titled.jpg',
                    textlessBackdropUrl: null,
                    rating: null,
                    genres: [],
                    overview: null,
                    year: null,
                });
                const presenter = create(
                    1024,
                    filmsOwn(added([noWide(1)])),
                    true
                );
                TestBed.tick();
                await settle();
                TestBed.tick();

                expect(decodeImage).toHaveBeenCalledWith(
                    'https://tmdb/titled.jpg'
                );
                expect(presenter.slides()).toEqual([]);

                done['https://tmdb/titled.jpg']();
                await settle();
                expect(presenter.slides()[0]).toMatchObject({
                    title: 'Film 1',
                    backdropUrl: 'https://tmdb/titled.jpg',
                    backdropSource: 'backdrop',
                });
            });

            // 5-FILMS-REVENU-GRANDE-IMAGE-DES-LA-1RE-IMAGE-F4: TMDB's
            // answers were asked for again at each visit.
            // 5-VITRINE-FILMS-SERIES-REDECODEE-AU-RETOUR-F4: each title
            // decoded two wide images, ten of 33 MB for five titles, and
            // showed one of them.
            it('opened again, decodes at once what TMDB already answered, asking nothing: one wide image a title, the next only when it fails', async () => {
                const { done, failed } = pending();
                tmdbEnabled.set(true);
                const answer = (id: number, titled = true) => ({
                    backdropUrl: titled
                        ? `https://tmdb/titled-${id}.jpg`
                        : null,
                    textlessBackdropUrl: `https://tmdb/textless-${id}.jpg`,
                    rating: null,
                    genres: [],
                    overview: null,
                    year: null,
                });
                tmdbAnswers.set('en-US//Film 1', answer(1));
                tmdbAnswers.set('en-US//Film 2', null);
                tmdbAnswers.set('en-US//Film 4', answer(4));
                tmdbAnswers.set('en-US//Film 5', answer(5, false));
                // 5-FILMS-5E-VIGNETTE-APRES-LES-AUTRES-F6: TMDB does not know
                // it, and said so before: its place is the next one's at once.
                tmdbAnswers.set('en-US//Film 6', null);
                const asked = () => decodeImage.mock.calls.map(([url]) => url);
                // Wide images of their own: the showcase keeps to them.
                const presenter = create(
                    1024,
                    filmsOwn(
                        added([
                            noWide(1),
                            wide(2),
                            noWide(6),
                            wide(3),
                            wide(4),
                            noWide(5),
                        ])
                    ),
                    true
                );
                TestBed.tick();

                expect(
                    getExtras.mock.calls.map(([item]) => item.title)
                ).toEqual(['Film 3']);
                // In the order of the places: the first title waits for none.
                expect(asked()).toEqual([
                    'https://tmdb/textless-1.jpg',
                    'https://images.example.test/wide-2.jpg',
                    'https://images.example.test/wide-3.jpg',
                    'https://tmdb/textless-4.jpg',
                    'https://tmdb/textless-5.jpg',
                ]);
                // None decoded yet: every place kept, no poster meanwhile.
                expect(presenter.slides()).toEqual([]);

                done['https://tmdb/textless-1.jpg']();
                await settle();
                expect(presenter.slides()[0].backdropUrl).toBe(
                    'https://tmdb/textless-1.jpg'
                );
                expect(presenter.thumbnails()).toEqual({
                    waiting: [1, 2, 3, 4],
                    order: [0],
                    ahead: [],
                });

                // The provider's own next, then TMDB's with its text.
                failed['https://tmdb/textless-4.jpg']();
                await settle();
                TestBed.tick();
                failed['https://images.example.test/wide-4.jpg']();
                await settle();
                TestBed.tick();
                expect(asked().slice(5)).toEqual([
                    'https://images.example.test/wide-4.jpg',
                    'https://tmdb/titled-4.jpg',
                ]);
                done['https://tmdb/titled-4.jpg']();
                await settle();
                expect(presenter.slides().map((s) => s.backdropUrl)).toEqual([
                    'https://tmdb/textless-1.jpg',
                    'https://tmdb/titled-4.jpg',
                ]);
            });

            // 5-VITRINE-FILMS-SERIES-REDECODEE-AU-RETOUR-F4: the first title
            // waited 119 to 146 ms, at each visit, for the image he had
            // just left.
            it('opened again, shows its first title at once on the image the last visit drew, decoding it no more', async () => {
                const { done } = pending();
                const tmdb = (name: string) =>
                    `https://image.tmdb.org/t/p/original/${name}.jpg`;
                const drawn: Record<
                    string,
                    (still: HTMLCanvasElement | null) => void
                > = {};
                const draw = jest.fn<
                    Promise<HTMLCanvasElement | null>,
                    [string, number]
                >(
                    (url) =>
                        new Promise((resolve) => {
                            drawn[url] = resolve;
                        })
                );
                TestBed.configureTestingModule({
                    providers: [
                        { provide: DASHBOARD_HERO_STILL_MAKER, useValue: draw },
                    ],
                });
                const [first, second] = [1, 2].map((id) => ({
                    ...film(id),
                    backdrop_url: tmdb(`wide-${id}`),
                }));
                const own = filmsOwn(added([first, second]));
                const visit = create(2560, own, true);
                TestBed.tick();
                done[tmdb('wide-1')]();
                await settle();
                TestBed.tick();
                // Another title's is still on its way: nothing more yet,
                // but its thumbnail (5-SERIES-BOUGE-ENCORE-450MS-F8).
                expect(visit.slides()).toHaveLength(1);
                expect(visit.thumbnails()).toEqual({
                    waiting: [1],
                    order: [0],
                    ahead: [
                        {
                            place: 1,
                            id: `added:${dashboardHeroItemKey(second)}`,
                            title: 'Film 2',
                            picture: tmdb('wide-2'),
                        },
                    ],
                });
                expect(draw).not.toHaveBeenCalled();

                done[tmdb('wide-2')]();
                await settle();
                TestBed.tick();
                // The first title's alone, as sharp as its slow zoom needs.
                expect(draw.mock.calls).toEqual([[tmdb('wide-1'), 2714]]);
                const still = document.createElement('canvas');
                drawn[tmdb('wide-1')](still);
                await settle();
                // This visit keeps its image, its slides worked out again or
                // not: its zoom would start again.
                visit.markImageFailed(tmdb('of-no-title'));
                TestBed.tick();
                expect(visit.slides()[0].still).toBeUndefined();

                decodeImage.mockClear();
                const again = TestBed.runInInjectionContext(
                    () => new DashboardHeroSlidesPresenter()
                );
                expect(
                    again
                        .slides()
                        .map((slide) => [
                            slide.title,
                            slide.backdropUrl,
                            slide.still,
                        ])
                ).toEqual([['Film 1', tmdb('wide-1'), still]]);
                TestBed.tick();
                expect(decodeImage.mock.calls).toEqual([[tmdb('wide-2')]]);
                expect(draw).toHaveBeenCalledTimes(1);

                // Another version of that film has the same image, and a
                // canvas one frame: the title that shows it keeps it, one
                // arriving above or not; gone, or at the next visit, the
                // first of the two has it.
                const twin = { ...film(3), backdrop_url: tmdb('wide-1') };
                const drawnOn = (page: DashboardHeroSlidesPresenter) =>
                    page.slides().map(({ title, still }) => [title, still]);
                own.sources.set(added([twin, first]));
                expect(drawnOn(again)).toEqual([
                    ['Film 3', undefined],
                    ['Film 1', still],
                ]);
                expect(
                    drawnOn(
                        TestBed.runInInjectionContext(
                            () => new DashboardHeroSlidesPresenter()
                        )
                    )
                ).toEqual([
                    ['Film 3', still],
                    ['Film 1', undefined],
                ]);
                own.sources.set(added([twin]));
                expect(drawnOn(again)).toEqual([['Film 3', still]]);

                // Two are held, the last shown the last to go; a provider's
                // own server is not asked again, nor one that said no.
                const stills = TestBed.inject(DashboardHeroStills);
                for (const [url, answer] of [
                    [tmdb('series'), document.createElement('canvas')],
                    [tmdb('wide-1'), null],
                    [tmdb('refused'), null],
                    [tmdb('refused'), null],
                    ['https://images.example.test/wide.jpg', null],
                    [tmdb('newer'), document.createElement('canvas')],
                ] as const) {
                    stills.keep(url);
                    drawn[url]?.(answer);
                    await settle();
                }
                expect([...stills.all().keys()]).toEqual([
                    tmdb('wide-1'),
                    tmdb('newer'),
                ]);
                expect(draw.mock.calls.map(([url]) => url)).toEqual(
                    ['wide-1', 'series', 'refused', 'newer'].map(tmdb)
                );
            });

            it('leaves the home page showing its wide images at once, drawing none for later; nor does a phone held upright, nor a showcase of posters', async () => {
                pending();
                const draw = jest.fn().mockResolvedValue(null);
                const open = (...page: Parameters<typeof create>) => {
                    TestBed.resetTestingModule();
                    TestBed.configureTestingModule({
                        providers: [
                            {
                                provide: DASHBOARD_HERO_STILL_MAKER,
                                useValue: draw,
                            },
                        ],
                    });
                    const presenter = create(...page);
                    TestBed.tick();
                    return presenter;
                };
                // One title alone, its image TMDB's: the one Films would draw.
                const backdropUrl =
                    'https://image.tmdb.org/t/p/original/parallel.jpg';
                const wideOne = { ...import1, backdrop_url: backdropUrl };
                addedItems.set([wideOne]);
                favorites.set([]);
                recentItems.set([]);

                expect(open(2560).slides()).toEqual([
                    expect.objectContaining({
                        backdropUrl,
                        backdropSource: 'backdrop',
                    }),
                ]);
                expect(draw).not.toHaveBeenCalled();

                setDecodeImage(jest.fn().mockResolvedValue(undefined));
                const drawnByFilms = async (item: PortalAddedItem) => {
                    const films = open(2560, filmsOwn(added([item])), true);
                    for (let turn = 0; turn < 2; turn++) {
                        await settle();
                        TestBed.tick();
                    }
                    expect(films.slides()).toHaveLength(1);
                    return draw.mock.calls.map(([url]) => url);
                };
                // Upright, it would come back stretched across the screen.
                expect(
                    await drawnByFilms({
                        ...noWide(1),
                        poster_url:
                            'https://image.tmdb.org/t/p/w500/upright.jpg',
                    })
                ).toEqual([]);
                // The phone's cards draw their own: one more to fetch.
                const { matchMedia } = window;
                window.matchMedia = jest.fn((media: string) => ({
                    matches: media === TOUCH_PHONE_MEDIA,
                    addEventListener: jest.fn(),
                    removeEventListener: jest.fn(),
                })) as unknown as typeof window.matchMedia;
                try {
                    expect(await drawnByFilms(wideOne)).toEqual([]);
                } finally {
                    window.matchMedia = matchMedia;
                }
                // The same title, on the PC, is drawn.
                expect(await drawnByFilms(wideOne)).toEqual([backdropUrl]);
            });
        });

        it('gives each title its second image with no text, sized as its first, and none on the home page (C261)', async () => {
            const settle = async () => {
                await Promise.resolve();
                await Promise.resolve();
            };
            tmdbEnabled.set(true);
            // The textless one is decoded before it shows; the default
            // decoder never answers.
            decodeImage.mockResolvedValue(undefined);
            getExtras.mockResolvedValue({
                backdropUrl: 'https://image.tmdb.org/t/p/w1280/titled.jpg',
                textlessBackdropUrl:
                    'https://image.tmdb.org/t/p/w1280/plain.jpg',
                secondBackdropUrl:
                    'https://image.tmdb.org/t/p/w1280/second.jpg',
                rating: null,
                genres: [],
                overview: null,
                year: null,
            });
            for (const screenPixels of [1024, 2560]) {
                TestBed.resetTestingModule();
                const films = create(
                    screenPixels,
                    filmsOwn(added([noWide(1)]))
                );
                TestBed.tick();
                await settle();
                TestBed.tick();
                await settle();
                TestBed.tick();
                const [shown] = films.slides();
                expect(shown.backdropUrl).toMatch(/\/plain\.jpg$/);
                // The same size as the first: only the file differs.
                expect(films.secondImages().get(shown.id)).toBe(
                    shown.backdropUrl!.replace('/plain.jpg', '/second.jpg')
                );
            }

            TestBed.resetTestingModule();
            addedItems.set([noWide(1)]);
            const home = create(2560);
            TestBed.tick();
            await settle();
            TestBed.tick();
            expect(home.slides().length).toBeGreaterThan(0);
            expect(home.secondImages().size).toBe(0);
        });
    });
});
