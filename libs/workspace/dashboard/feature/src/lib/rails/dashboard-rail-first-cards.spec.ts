import { NgTemplateOutlet } from '@angular/common';
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore, TmdbCardPostersService } from '@iptvnator/services';
import {
    type CoverSize,
    DASHBOARD_RAIL_DEFAULT_ORDER,
    DEFAULT_DASHBOARD_RAILS_SETTINGS,
} from '@iptvnator/shared/interfaces';
import { DialogService, PosterTwins } from '@iptvnator/ui/components';
import {
    DashboardDataService,
    DashboardRecommendationsService,
    DashboardTrendingService,
    DashboardUpcomingService,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    WORKSPACE_SHELL_ACTIONS,
    WorkspaceScrollMemoryService,
} from '@iptvnator/workspace/shell/util';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import {
    DASHBOARD_RAIL_COVERS,
    DASHBOARD_RAIL_STEPS,
    dashboardRailShownCards,
} from './dashboard-rail-first-cards';
import {
    DashboardRailCard,
    DashboardRailComponent,
} from './dashboard-rail.component';
import { DASHBOARD_RAIL_ROWS } from './dashboard-rails-below';
import { WorkspaceDashboardRailsComponent } from './workspace-dashboard-rails.component';

const film = (id: number, more: Partial<DashboardRailCard> = {}) =>
    ({
        id: `film-${id}`,
        title: `Film ${id}`,
        icon: 'movie',
        contentType: 'movie',
        link: ['/workspace'],
        ...more,
    }) as DashboardRailCard;
const FILMS = Array.from({ length: 24 }, (_, index) => film(index + 1));
/** 1,024 px of medium posters, 150 px from one to the next. */
const SHOWN = 7;

// 5-ACCUEIL-F4 — the lock of the cause: Home built every card of every row
// before its first image.
describe('the cards a row builds first (5-ACCUEIL-F4)', () => {
    let frames: FrameRequestCallback[];
    const rowOrder = signal([...DASHBOARD_RAIL_DEFAULT_ORDER]);
    const rowSwitches = signal({ ...DEFAULT_DASHBOARD_RAILS_SETTINGS });
    const covers = signal<CoverSize>('medium');
    const favorites = signal<object[]>([]);
    const width = window.innerWidth;
    const observers = globalThis as unknown as { ResizeObserver: unknown };
    const resizeObserver = observers.ResizeObserver;
    const scrollTo = Element.prototype.scrollTo;

    beforeEach(async () => {
        jest.useFakeTimers();
        frames = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
            (callback) => frames.push(callback)
        );
        Element.prototype.scrollTo = jest.fn();
        observers.ResizeObserver = class {
            observe = jest.fn();
            unobserve = jest.fn();
            disconnect = jest.fn();
        };
        setWidth(1024);
        rowOrder.set([...DASHBOARD_RAIL_DEFAULT_ORDER]);
        rowSwitches.set({ ...DEFAULT_DASHBOARD_RAILS_SETTINGS });
        covers.set('medium');
        await TestBed.configureTestingModule({
            imports: [DashboardRailComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                {
                    provide: SettingsStore,
                    useValue: {
                        stripCountryPrefix: signal(false),
                        coverSize: covers,
                        dashboardRailOrder: rowOrder,
                        dashboardRails: rowSwitches,
                    },
                },
                ...homeProviders(),
            ],
        })
            .overrideComponent(WorkspaceDashboardRailsComponent, {
                set: {
                    imports: [NgTemplateOutlet, TranslateModule],
                    providers: [],
                    schemas: [NO_ERRORS_SCHEMA],
                },
            })
            .compileComponents();
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        jest.restoreAllMocks();
        jest.useRealTimers();
        observers.ResizeObserver = resizeObserver;
        Element.prototype.scrollTo = scrollTo;
        setWidth(width);
    });

    /** What the page itself reads: one saved film, one new, one new series. */
    function homeProviders() {
        const title = (id: number, type: 'movie' | 'series') => ({
            id,
            xtream_id: id,
            title: `Title ${id}`,
            type,
            playlist_id: 'p1',
            playlist_name: 'Portal',
            category_id: '1',
            added_at: '2026-12-01',
            source: 'xtream',
        });
        favorites.set([title(1, 'movie')]);
        const known: Record<string, unknown> = {
            globalFavoriteItems: favorites,
            xtreamRecentlyAddedMovies: signal([title(2, 'movie')]),
            xtreamRecentlyAddedSeries: signal([title(3, 'series')]),
            playlists: signal([{}]),
            xtreamPlaylistCount: signal(1),
            globalFavoritesLoading: signal(false),
            globalRecentLoading: signal(false),
            xtreamRecentlyAddedLoading: signal(false),
        };
        // Whatever else it asks: an empty list, and what it loads is loaded.
        const data = new Proxy(known, {
            get: (from, name) => from[name as string] ?? (() => []),
        });
        const none = {
            isAvailable: false,
            loading: () => false,
            items: () => [],
            answers: [],
        };
        return [
            { provide: DashboardDataService, useValue: data },
            { provide: DashboardTrendingService, useValue: none },
            { provide: DashboardRecommendationsService, useValue: none },
            { provide: DashboardUpcomingService, useValue: none },
            {
                provide: DashboardLiveEpgPresenter,
                useValue: {
                    connect: jest.fn(),
                    enrich: (items: unknown) => items,
                },
            },
            ...[MatSnackBar, DialogService, WORKSPACE_SHELL_ACTIONS].map(
                (provide) => ({ provide, useValue: {} })
            ),
        ];
    }

    function setWidth(value: number): void {
        Object.defineProperty(window, 'innerWidth', {
            configurable: true,
            writable: true,
            value,
        });
        window.dispatchEvent(new Event('resize'));
    }

    function row(items = FILMS, testId = 'row', resume = false) {
        const fixture = TestBed.createComponent(DashboardRailComponent);
        fixture.componentRef.setInput('label', 'Films');
        fixture.componentRef.setInput('items', items);
        fixture.componentRef.setInput('testId', testId);
        fixture.componentRef.setInput('resume', resume);
        fixture.detectChanges();
        return fixture;
    }

    const host = (fixture: ComponentFixture<unknown>) =>
        fixture.nativeElement as HTMLElement;
    const cards = (fixture: ComponentFixture<unknown>) =>
        Array.from(host(fixture).querySelectorAll<HTMLElement>('.rail__card'));
    const room = (fixture: ComponentFixture<unknown>) =>
        host(fixture).querySelector<HTMLElement>('.rail__rest')?.style.width;
    const metaLines = (fixture: ComponentFixture<unknown>) =>
        host(fixture).querySelectorAll('.rail__card-meta-row').length;

    /** The frame's callbacks, which run before the image is drawn. */
    function runFrame(fixture: ComponentFixture<unknown>): void {
        frames.splice(0).forEach((frame) => frame(0));
        fixture.detectChanges();
    }
    function drawFirstImage(fixture: ComponentFixture<unknown>): void {
        runFrame(fixture);
        jest.runOnlyPendingTimers();
        fixture.detectChanges();
    }

    it('builds those its window shows, the room of the others kept, and the others once the first image is drawn', () => {
        const fixture = row();
        const first = cards(fixture);
        expect(first).toHaveLength(SHOWN);
        expect(room(fixture)).toBe(
            'calc(17 * (var(--rail-card-width) + var(--rail-gap)) - var(--rail-gap))'
        );

        runFrame(fixture);
        expect(cards(fixture)).toHaveLength(SHOWN);

        drawFirstImage(fixture);
        const all = cards(fixture);
        expect(all.map((card) => card.dataset['cardId'])).toEqual(
            FILMS.map(({ id }) => id)
        );
        // The first ones are the same elements: nothing is drawn twice.
        expect(first.every((card, index) => card === all[index])).toBe(true);
        expect(room(fixture)).toBeUndefined();
    });

    it('builds a short row at once, with no room beside it', () => {
        const fixture = row(FILMS.slice(0, SHOWN));
        expect(cards(fixture)).toHaveLength(SHOWN);
        expect(room(fixture)).toBeUndefined();
    });

    it('keeps the line under the titles while a waiting card has one: the row never grows', () => {
        const fixture = row([
            ...FILMS.slice(0, 20),
            film(21, { subtitle: 'My account' }),
        ]);
        expect(metaLines(fixture)).toBe(SHOWN);
        drawFirstImage(fixture);
        expect(metaLines(fixture)).toBe(1);

        // No card has one: no empty line, first image or not.
        expect(metaLines(row(FILMS, 'other'))).toBe(0);
    });

    // 5-ACCUEIL-REPRENDRE-TITRE-LONG-SAUTE: a title on two lines among the
    // cards that waited pushed the whole page down after the first image.
    it('builds « Reprendre » whole on a PC, whose titles take one line or two', () => {
        const pc = row(FILMS, 'resume', true);
        expect(cards(pc)).toHaveLength(24);
        expect(room(pc)).toBeUndefined();
        pc.destroy();

        setWidth(390);
        expect(cards(row(FILMS, 'resume', true))).toHaveLength(2);
    });

    // 3.23: a phone asks TMDB for the size its cards draw.
    it('asks for its pictures at the width of a poster, « Reprendre » at its own', () => {
        const asked = jest.spyOn(TestBed.inject(PosterTwins), 'cardAddresses');
        const imageUrl = 'http://img.test/a.jpg';
        row([film(1, { imageUrl })]);
        expect(asked).toHaveBeenCalledWith(imageUrl, undefined);
        asked.mockClear();
        row([film(1, { imageUrl })], 'resume', true);
        expect(asked).toHaveBeenCalledWith(imageUrl, 252);
    });

    // The mobile app, 4.32: « seulement pour ce qui est à l'écran ».
    it('gives the phone app the cards its window shows to name, the others once the row is scrolled', () => {
        const page = globalThis as { AuroraPhone?: object };
        const drawn = jest.spyOn(
            TestBed.inject(TmdbCardPostersService),
            'drawn'
        );
        const told = () =>
            new Set(drawn.mock.calls.map(([title]) => title)).size;
        drawFirstImage(row());
        expect(told()).toBe(0);

        page.AuroraPhone = { tell: () => undefined };
        try {
            const imageUrl = 'http://img.test/a.jpg';
            const items = [film(1, { imageUrl }), ...FILMS.slice(1)];
            const fixture = row(items, 'phone');
            drawFirstImage(fixture);
            expect(cards(fixture)).toHaveLength(24);
            expect(drawn).toHaveBeenCalledWith('Film 1', 'movie', imageUrl);
            expect(told()).toBe(SHOWN);

            fixture.componentInstance.canScrollLeft.set(true);
            fixture.detectChanges();
            expect(told()).toBe(24);
        } finally {
            delete page.AuroraPhone;
        }
    });

    it('builds a row left scrolled sideways whole when it comes back, and no other', () => {
        const left = row();
        left.componentInstance.canScrollLeft.set(true);
        left.destroy();
        expect(cards(row(FILMS, 'other'))).toHaveLength(SHOWN);
        const back = row();
        expect(cards(back)).toHaveLength(24);

        // Left at its start this time.
        back.destroy();
        expect(cards(row())).toHaveLength(SHOWN);
    });

    it('follows the window: a wider one shows more', () => {
        row().destroy();
        setWidth(1920);
        expect(cards(row())).toHaveLength(13);
    });

    // The lock of the cause: a Home opened again built the cards of every
    // row under the window before its first image.
    describe('a row the window opens above (5-ACCUEIL-RANGEES-SOUS-L-ECRAN-F4)', () => {
        const scope = globalThis as unknown as {
            IntersectionObserver?: unknown;
        };
        const windowHeight = window.innerHeight;
        let page: HTMLElement;
        let watched: Set<Element>;
        let notice: IntersectionObserverCallback;
        let openingTop: jest.SpyInstance;

        beforeEach(() => {
            page = document.createElement('section');
            page.className = 'rails-page';
            document.body.append(page);
            watched = new Set();
            scope.IntersectionObserver = class {
                constructor(
                    callback: IntersectionObserverCallback,
                    private readonly options?: IntersectionObserverInit
                ) {
                    // A row watches its own cards too, in its own track.
                    if (!options) notice = callback;
                }
                observe(element: Element): void {
                    if (!this.options) watched.add(element);
                }
                unobserve(element: Element): void {
                    if (!this.options) watched.delete(element);
                }
                disconnect = jest.fn();
            };
            openingTop = jest
                .spyOn(
                    TestBed.inject(WorkspaceScrollMemoryService),
                    'openingTop'
                )
                .mockReturnValue(0);
            setHeight(700);
        });

        afterEach(() => {
            delete scope.IntersectionObserver;
            page.remove();
            setHeight(windowHeight);
        });

        function setHeight(value: number): void {
            Object.defineProperty(window, 'innerHeight', {
                configurable: true,
                writable: true,
                value,
            });
            window.dispatchEvent(new Event('resize'));
        }

        /** A visit: the row stood `top` px down the page, itself scrolled. */
        function visit(
            testId: string,
            top: number,
            scrolled = 0,
            tall = 300
        ): void {
            const fixture = TestBed.createComponent(DashboardRailComponent);
            page.append(host(fixture));
            fixture.componentRef.setInput('label', 'Films');
            fixture.componentRef.setInput('items', FILMS);
            fixture.componentRef.setInput('testId', testId);
            fixture.detectChanges();
            expect([...watched]).toEqual([host(fixture)]);
            const pageTop = 60 - scrolled;
            jest.spyOn(page, 'getBoundingClientRect').mockReturnValue({
                top: pageTop,
            } as DOMRect);
            notice(
                [
                    {
                        target: host(fixture),
                        boundingClientRect: {
                            top: pageTop + top,
                            bottom: pageTop + top + tall,
                        },
                    } as unknown as IntersectionObserverEntry,
                ],
                {} as IntersectionObserver
            );
            fixture.destroy();
            // Nothing is watched for a page that is gone.
            expect(watched.size).toBe(0);
        }

        it('builds one card first, the room of the others kept, and the others once the first image is drawn', () => {
            visit('under', 700);
            const fixture = row(FILMS, 'under');
            const first = cards(fixture);
            expect(first).toHaveLength(1);
            expect(room(fixture)).toBe(
                'calc(23 * (var(--rail-card-width) + var(--rail-gap)) - var(--rail-gap))'
            );

            drawFirstImage(fixture);
            expect(cards(fixture)).toHaveLength(24);
            expect(cards(fixture)[0]).toBe(first[0]);
            expect(room(fixture)).toBeUndefined();
        });

        it('builds what the window shows of a row that stood in it, or was never seen', () => {
            visit('under', 700);
            visit('in', 699);
            expect(cards(row(FILMS, 'in'))).toHaveLength(SHOWN);
            expect(cards(row(FILMS, 'new'))).toHaveLength(SHOWN);
        });

        it('counts from where the page opens: a Back opens it further down', () => {
            // Told while the page was scrolled: the same place all the same.
            visit('middle', 1500, 900);
            expect(cards(row(FILMS, 'middle'))).toHaveLength(1);
            openingTop.mockReturnValue(900);
            expect(cards(row(FILMS, 'middle'))).toHaveLength(SHOWN);
        });

        // Idea 195: a row moved up to the window opened with one card.
        it.each([
            [
                'put in another order',
                () => rowOrder.update((order) => [...order].reverse()),
            ],
            [
                'switched on or off',
                () =>
                    rowSwitches.update((rows) => ({
                        ...rows,
                        liveFavorites: !rows.liveFavorites,
                    })),
            ],
        ])('forgets where each row stood once they are %s', (_, change) => {
            visit('under', 700);
            change();
            expect(cards(row(FILMS, 'under'))).toHaveLength(SHOWN);

            // Seen again since: its new place counts.
            visit('under', 700);
            expect(cards(row(FILMS, 'under'))).toHaveLength(1);
        });

        it('follows a window made taller', () => {
            visit('under', 700);
            setHeight(1000);
            expect(cards(row(FILMS, 'under'))).toHaveLength(SHOWN);
        });

        it('builds « Reprendre » whole on a PC, wherever it stood', () => {
            visit('resume', 2000);
            expect(cards(row(FILMS, 'resume', true))).toHaveLength(24);
        });

        // The lock of the cause: with one card, a row under the window still
        // built its title, its buttons and its menu before the first image.
        describe('on the page itself (5-ACCUEIL-RANGEES-SOUS-L-ECRAN-PAS-BATIES-F5)', () => {
            const SAVED = 'dashboard-favorite-vod-rail';
            const NEW_FILMS = 'dashboard-xtream-recently-added-rail';
            const NEW_SERIES = 'dashboard-xtream-recent-series-rail';
            const ALL = [SAVED, NEW_FILMS, NEW_SERIES];

            /** Home, whose rows only tell their name; what each holds first. */
            function home() {
                const fixture = TestBed.createComponent(
                    WorkspaceDashboardRailsComponent
                );
                fixture.detectChanges();
                return fixture;
            }
            /** From the top: the name of a row, the height of an empty room. */
            const held = (fixture: ComponentFixture<unknown>) =>
                Array.from(
                    host(fixture).querySelectorAll<
                        HTMLElement & { testId?: string }
                    >('lib-dashboard-rail, .rails-room')
                ).map((part) => part.testId ?? part.style.height);

            it('builds no row under the window before the first image, the room of each kept', () => {
                visit(SAVED, 400);
                visit(NEW_FILMS, 728);
                visit(NEW_SERIES, 1056, 0, 340);
                const fixture = home();
                // Both rows of new titles hold one place: 728 to 1,396 px.
                expect(held(fixture)).toEqual([SAVED, '668px']);

                runFrame(fixture);
                expect(held(fixture)).toEqual([SAVED, '668px']);

                drawFirstImage(fixture);
                expect(held(fixture)).toEqual(ALL);
            });

            it('builds a place at once when the window may show one of its rows', () => {
                visit(NEW_FILMS, 699);
                visit(NEW_SERIES, 1027);
                expect(held(home())).toEqual(ALL);
            });

            it('counts from where a Back opens the page', () => {
                visit(NEW_FILMS, 1500);
                expect(held(home())).toEqual([SAVED, '300px']);
                openingTop.mockReturnValue(900);
                expect(held(home())).toEqual(ALL);
            });

            it('forgets the rooms once the covers are of another size', () => {
                visit(NEW_FILMS, 728);
                covers.set('small');
                expect(held(home())).toEqual(ALL);
            });

            it('never takes away a row already built, seen under the window for the first time', () => {
                const fixture = home();
                const built = host(fixture).querySelector('lib-dashboard-rail');
                visit(SAVED, 728);
                favorites.update((items) => [...items]);
                fixture.detectChanges();
                expect(held(fixture)).toEqual(ALL);
                expect(host(fixture).contains(built)).toBe(true);
            });

            it('knows every row of the page, each in its place', () => {
                const page = readFileSync(
                    resolve(
                        __dirname,
                        'workspace-dashboard-rails.component.html'
                    ),
                    'utf8'
                );
                const places = page.matchAll(
                    /<ng-template #(\w+)>([\s\S]*?)<\/ng-template>/g
                );
                expect(
                    Object.fromEntries(
                        [...places].map(([, place, rows]) => [
                            place,
                            Array.from(
                                rows.matchAll(
                                    /testId\]?="'?(dashboard-[\w-]+-rail)'?"/g
                                ),
                                ([, id]) => id
                            ),
                        ])
                    )
                ).toEqual(DASHBOARD_RAIL_ROWS);
            });
        });
    });

    it('leaves nothing behind when its page goes before the first image', () => {
        const cancelled = jest.spyOn(window, 'cancelAnimationFrame');
        const early = row();
        const asked = frames.length;
        early.destroy();
        for (let id = 1; id <= asked; id++) {
            expect(cancelled).toHaveBeenCalledWith(id);
        }

        frames = [];
        const late = row(FILMS, 'other');
        const wait = jest.spyOn(window, 'setTimeout');
        const stop = jest.spyOn(window, 'clearTimeout');
        frames.splice(0).forEach((frame) => frame(0));
        expect(wait).toHaveBeenCalledTimes(1);
        late.destroy();
        expect(stop).toHaveBeenCalledWith(wait.mock.results[0].value);
    });

    // 5-MOUVEMENT-REFAIT-TOUT-F8: a template `(scroll)` redrew every card of
    // the row, and the page around it, at each frame of a scroll.
    it('scrolls without redrawing a card, its arrows still following', () => {
        const fixture = row(FILMS.slice(0, 2));
        const track = host(fixture).querySelector('.rail__track') as Element;
        Object.defineProperties(track, {
            clientWidth: { value: 1000 },
            scrollWidth: { value: 2000 },
        });
        const scroll = (left: number) => {
            track.scrollLeft = left;
            track.dispatchEvent(new Event('scroll'));
            fixture.detectChanges();
        };
        const arrows = () =>
            ['left', 'right'].filter((side) =>
                host(fixture).querySelector(
                    `.rail__chev--${side}.rail__chev--visible`
                )
            );

        scroll(0);
        expect(arrows()).toEqual(['right']);
        scroll(100);
        expect(arrows()).toEqual(['left', 'right']);

        const drawn = jest.spyOn(
            fixture.componentInstance as unknown as {
                cardTitle(card: DashboardRailCard): string;
            },
            'cardTitle'
        );
        for (const left of [200, 300, 400]) scroll(left);
        expect(drawn).not.toHaveBeenCalled();

        // An arrow that changes is drawn, and the count above does count.
        scroll(1000);
        expect(arrows()).toEqual(['left']);
        expect(drawn).toHaveBeenCalled();
    });

    it.each([
        // The PC: medium posters, very small ones, channels, « Reprendre ».
        [1920, 'cover', false, 'medium', 13],
        [1920, 'cover', false, 'xsmall', 19],
        [1280, 'cover', false, 'large', 7],
        [1920, 'channel', false, 'medium', 8],
        [1920, 'cover', true, 'medium', Infinity],
        // A phone wears its own sizes, whatever the setting.
        [390, 'cover', false, 'large', 4],
        [390, 'channel', false, 'medium', 3],
        [390, 'cover', true, 'medium', 2],
    ] as const)(
        'at %i px, a %s row (resume: %s, %s) shows %i cards at the most',
        (px, layout, resume, size, shown) => {
            expect(dashboardRailShownCards(px, layout, resume, size)).toBe(
                shown
            );
        }
    );

    it('knows the widths the sheets give the cards', () => {
        const geometry = readFileSync(
            resolve(__dirname, '_dashboard-rail-geometry.scss'),
            'utf8'
        );
        const phoneSheet = readFileSync(
            resolve(__dirname, 'dashboard-rail-phone.scss'),
            'utf8'
        );
        const px = (text: string, before: RegExp): number =>
            Number(new RegExp(`${before.source}\\s*(\\d+)px`).exec(text)?.[1]);
        const body = (text: string, name: string): string =>
            text.slice(text.indexOf(name)).split('\n}')[0];
        const channel = body(geometry, '@mixin channel-track-tokens');
        const phoneGap = px(geometry, /\$phone-card-gap:/);
        const steps = DASHBOARD_RAIL_STEPS;

        expect(geometry).toContain(
            'calc(var(--cover-rail-width, 172px) * 132 / 172)'
        );
        expect(px(body(geometry, '@mixin host-tokens'), /--rail-gap:/)).toBe(
            steps.gap
        );
        expect(
            px(channel, /--rail-card-width:/) + px(channel, /--rail-gap:/)
        ).toBe(steps.channel);
        expect(px(geometry, /\$phone-poster-width:/) + phoneGap).toBe(
            steps.phoneCover
        );
        expect(px(geometry, /\$phone-channel-width:/) + phoneGap).toBe(
            steps.phoneChannel
        );
        expect(px(geometry, /\$phone-resume-width:/) + phoneGap).toBe(
            steps.phoneResume
        );
        // Its cards may wait: a title there never takes a second line.
        expect(
            /\.rail--resume \{[\s\S]*?\.rail__card-title \{([^}]*)\}/.exec(
                phoneSheet
            )?.[1]
        ).toContain('white-space: nowrap');

        const covers = readFileSync(
            resolve(
                __dirname,
                '../../../../../../../apps/web/src/_cover-size.scss'
            ),
            'utf8'
        );
        for (const [size, cover] of Object.entries(DASHBOARD_RAIL_COVERS)) {
            const rule = body(covers, `:root[data-cover-size='${size}']`);
            expect(px(rule, /--cover-rail-width:/)).toBe(cover);
        }
    });
});
