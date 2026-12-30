import {
    Component,
    CUSTOM_ELEMENTS_SCHEMA,
    type ExistingProvider,
    input,
    output,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationStart, Router } from '@angular/router';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { provideTranslateService, TranslatePipe } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import type { GridListItem } from '@iptvnator/portal/shared/ui';
import type { WorkspaceBackTarget } from '@iptvnator/portal/shared/util';
import {
    provideWorkspaceSheetPrefetch,
    XTREAM_DATA_SOURCE,
} from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    XTREAM_NEW_TITLES_LIST_EVENT,
    XTREAM_NEW_TITLES_LIST_KEY,
    XtreamNewTitlesLanguage,
    type XtreamNewTitlesList,
} from '@iptvnator/services';
import { keepPhoneCategories } from '@iptvnator/services/xtream-phone-categories';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Subject } from 'rxjs';
import { XTREAM_CATALOG_SORT_STATE } from '../xtream-catalog-facade.service';
import { NEW_TITLES_SIZES, newTitlesOnScreen } from './new-titles-first-cards';
import { NewTitlesKept } from './new-titles-kept';
import { XtreamNewTitlesPageComponent } from './xtream-new-titles-page.component';

/** Films' grid, as the page hands it its titles. */
@Component({
    selector: 'app-grid-list',
    template: `<div class="grid-list__grid">
        @for (item of items(); track $index) {
            <mat-card [attr.data-catalog-focus-key]="item['id']"></mat-card>
        }
    </div>`,
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
})
class GridStub {
    readonly items = input<readonly GridListItem[]>([]);
    readonly type = input<string>('');
    readonly auroraCards = input(false);
    readonly categoryNames = input<ReadonlyMap<string, string> | null>(null);
    readonly itemClicked = output<GridListItem>();
    readonly itemPrefetch = output<{ item: GridListItem; urgent: boolean }>();
}

function row(xtreamId: number, categoryId: number) {
    return {
        id: xtreamId * 10,
        category_id: categoryId,
        title: `Titre ${xtreamId}`,
        rating: '',
        poster_url: `http://img.example/${xtreamId}.jpg`,
        xtream_id: xtreamId,
    };
}

const ACCOUNT = {
    _id: 'acc',
    title: 'Mon compte',
    serverUrl: 'http://panel.example',
    username: 'u',
    password: 'p',
} as PlaylistMeta;

describe('XtreamNewTitlesPageComponent (3R-NOUVEAUTES-ECRAN)', () => {
    let navigate: jest.Mock;
    let prefetch: jest.Mock;
    let back: jest.Mock;
    let register: jest.Mock;
    let registered: WorkspaceBackTarget[];
    let routerEvents: Subject<unknown>;
    /** What brings the page: a click, or a Back. */
    let trigger: 'imperative' | 'popstate';
    let getContentByXtreamIds: jest.Mock;
    /** What the phone app's data source holds of the last update (4.68). */
    let getNewTitles: jest.Mock;
    /** The language rule per account (C372); null: every title. */
    let rule: jest.Mock;
    let follows: string;

    beforeEach(() => {
        rule = jest.fn().mockResolvedValue(null);
        getNewTitles = jest.fn();
        follows = 'off';
        routerEvents = new Subject();
        trigger = 'imperative';
    });

    async function render(
        list: XtreamNewTitlesList | null,
        rows: Record<number, ReturnType<typeof row>> = {},
        playlists: PlaylistMeta[] = [ACCOUNT]
    ) {
        localStorage.clear();
        if (list)
            localStorage.setItem(
                XTREAM_NEW_TITLES_LIST_KEY,
                JSON.stringify(list)
            );
        navigate = jest.fn().mockResolvedValue(true);
        back = jest.fn();
        registered = [];
        register = jest.fn((target: WorkspaceBackTarget) => {
            registered.push(target);
            return () => undefined;
        });
        getContentByXtreamIds = jest.fn(async (ids: readonly number[]) =>
            ids.map((id) => rows[id] ?? null)
        );
        prefetch = jest.fn();
        // The page keeps its own provider: only the service behind it is fake.
        const { useExisting } =
            provideWorkspaceSheetPrefetch() as ExistingProvider;
        TestBed.configureTestingModule({
            providers: [
                { provide: useExisting, useValue: { prefetch } },
                provideTranslateService(),
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: playlists },
                    ],
                }),
                {
                    provide: DatabaseService,
                    useValue: {
                        getContentByXtreamIds,
                        getXtreamCategories: jest
                            .fn()
                            .mockResolvedValue([
                                { id: 40, name: 'FR | Films' },
                            ]),
                    },
                },
                { provide: XTREAM_DATA_SOURCE, useValue: { getNewTitles } },
                {
                    provide: Router,
                    useValue: {
                        navigate,
                        events: routerEvents,
                        currentNavigation: () => ({ trigger }),
                    },
                },
                {
                    provide: WorkspaceBackNavigationService,
                    useValue: { back, register },
                },
                // « Français seul » off unless a test says otherwise (C372).
                {
                    provide: XtreamNewTitlesLanguage,
                    useValue: { rule, follows: () => follows },
                },
            ],
        });
        TestBed.overrideComponent(XtreamNewTitlesPageComponent, {
            set: {
                imports: [GridStub, TranslatePipe],
                schemas: [CUSTOM_ELEMENTS_SCHEMA],
            },
        });
        const first = await visit();
        return { ...first, visit };
    }

    /** One visit of the page, in the app `render` set up. */
    async function visit() {
        const fixture = TestBed.createComponent(XtreamNewTitlesPageComponent);
        // Its own sheet, which jest leaves out: the page scrolls by itself.
        fixture.nativeElement.style.overflowY = 'auto';
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve, 0));
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        /** What the page shows: a chip hides the other kind's. */
        const shown = (selector: string) =>
            Array.from(element.querySelectorAll<HTMLElement>(selector)).filter(
                (node) => !node.closest('[hidden]')
            );
        const find = (id: string) => shown(`[data-test-id="${id}"]`)[0] ?? null;
        const grids = () =>
            shown('app-grid-list').map(
                (node) =>
                    fixture.debugElement.query(
                        (debug) => debug.nativeElement === node
                    ).componentInstance as GridStub
            );
        return { fixture, find, grids };
    }

    afterEach(() => {
        TestBed.resetTestingModule();
        localStorage.clear();
    });

    it('shows the films then the series of the list, in its order, with the chips when there are both', async () => {
        const { find, grids } = await render(
            {
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [3, 1], series: [21] }],
            },
            { 3: row(3, 40), 1: row(1, 40), 21: row(21, 50) }
        );

        expect(find('new-titles-chips')).not.toBeNull();
        expect(find('new-titles-chip-all')?.textContent).toContain('3');
        expect(find('new-titles-empty')).toBeNull();
        const [movies, series] = grids();
        expect(movies.items().map((item) => item['xtream_id'])).toEqual([3, 1]);
        expect(movies.type()).toBe('vod');
        expect(movies.auroraCards()).toBe(true);
        expect(movies.categoryNames()?.get('40')).toBe('FR | Films');
        expect(series.items().map((item) => item['xtream_id'])).toEqual([21]);
        expect(series.type()).toBe('series');
        // The subtitle names the account.
        expect(find('new-titles-subtitle')?.textContent).toContain(
            'WORKSPACE.NEW_TITLES.SUBTITLE'
        );
    });

    it('« Français seul » on: shows only what its account’s rule keeps — a list all foreign shows the empty page (C372)', async () => {
        rule.mockResolvedValue(
            (_type: string, item: { xtream_id: number }) => item.xtream_id !== 1
        );
        const list = {
            at: Date.now(),
            accounts: [{ playlistId: 'acc', movies: [3, 1], series: [21] }],
        };
        const rows = { 3: row(3, 40), 1: row(1, 40), 21: row(21, 50) };
        const { find, grids } = await render(list, rows);

        expect(rule).toHaveBeenCalledWith(
            'acc',
            expect.objectContaining({ playlistId: 'acc' })
        );
        const [movies, series] = grids();
        expect(movies.items().map((item) => item['xtream_id'])).toEqual([3]);
        expect(series.items().map((item) => item['xtream_id'])).toEqual([21]);
        expect(find('new-titles-chip-all')?.textContent).toContain('2');
        TestBed.resetTestingModule();

        rule.mockResolvedValue(() => false);
        const none = await render(list, rows);
        expect(none.find('new-titles-empty')).not.toBeNull();
        expect(none.grids()).toEqual([]);
    });

    it('a chip shows its kind only; films alone have no chips', async () => {
        const page = await render(
            {
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [3], series: [21] }],
            },
            { 3: row(3, 40), 21: row(21, 50) }
        );
        page.find('new-titles-chip-series')?.click();
        page.fixture.detectChanges();
        expect(page.find('new-titles-movies')).toBeNull();
        expect(page.grids().map((grid) => grid.type())).toEqual(['series']);
        page.find('new-titles-chip-movies')?.click();
        page.fixture.detectChanges();
        expect(page.grids().map((grid) => grid.type())).toEqual(['vod']);
        TestBed.resetTestingModule();

        const alone = await render(
            {
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [3], series: [] }],
            },
            { 3: row(3, 40) }
        );
        expect(alone.find('new-titles-chips')).toBeNull();
        expect(alone.grids().map((grid) => grid.type())).toEqual(['vod']);
        expect(alone.find('new-titles-series')).toBeNull();
    });

    it("a poster opens its sheet as the dashboard's « Nouveaux films » opens it: its account, kind, category and id", async () => {
        const { grids } = await render(
            {
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [3], series: [21] }],
            },
            { 3: row(3, 40), 21: row(21, 50) }
        );
        const [movies, series] = grids();
        // Rested on, then pressed: the sheet its click opens, asked ahead.
        movies.itemPrefetch.emit({ item: movies.items()[0], urgent: false });
        series.itemPrefetch.emit({ item: series.items()[0], urgent: true });
        expect(prefetch.mock.calls).toEqual([
            [{ kind: 'vod', id: 3, categoryId: 40, playlistId: 'acc' }, false],
            [
                { kind: 'series', id: 21, categoryId: 50, playlistId: 'acc' },
                true,
            ],
        ]);
        expect(navigate).not.toHaveBeenCalled();
        movies.itemClicked.emit(movies.items()[0]);
        series.itemClicked.emit(series.items()[0]);

        expect(navigate.mock.calls).toEqual([
            [
                ['/workspace', 'xtreams', 'acc', 'vod', '40', '3'],
                { state: undefined },
            ],
            [
                ['/workspace', 'xtreams', 'acc', 'series', '50', '21'],
                { state: undefined },
            ],
        ]);
    });

    it('« Tous les films » opens Films sorted by « Ajouts récents » for this visit, never writing the saved order', async () => {
        localStorage.setItem('xtream-category-sort-mode', 'name-asc');
        const { find } = await render(
            {
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [3], series: [] }],
            },
            { 3: row(3, 40) }
        );
        localStorage.setItem('xtream-category-sort-mode', 'name-asc');
        find('new-titles-all-movies')?.click();

        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'acc', 'vod'],
            { state: { [XTREAM_CATALOG_SORT_STATE]: 'date-desc' } }
        );
        expect(localStorage.getItem('xtream-category-sort-mode')).toBe(
            'name-asc'
        );
    });

    it('without a list, or with every title gone since: the empty page, its two ways in, and Back', async () => {
        const none = await render(null);
        expect(getContentByXtreamIds).not.toHaveBeenCalled();
        expect(none.find('new-titles-empty')).not.toBeNull();
        expect(none.find('new-titles-subtitle')).toBeNull();
        expect(none.grids()).toEqual([]);
        none.find('new-titles-empty-series')?.click();
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'acc', 'series'],
            { state: { [XTREAM_CATALOG_SORT_STATE]: 'date-desc' } }
        );
        // Back is the header's pill, never a button of the page's own.
        expect(
            Array.from(none.fixture.nativeElement.querySelectorAll('button'))
                .map((node) => (node as HTMLElement).textContent ?? '')
                .filter((text) => /BACK/.test(text))
        ).toEqual([]);
        expect(register).toHaveBeenCalledTimes(1);
        registered[0].run();
        expect(back).toHaveBeenCalledTimes(1);
        expect(back.mock.calls[0][0]()).toBe('/workspace/dashboard');
        TestBed.resetTestingModule();

        const gone = await render({
            at: Date.now(),
            accounts: [{ playlistId: 'acc', movies: [8], series: [] }],
        });
        expect(gone.find('new-titles-empty')).not.toBeNull();
        expect(gone.grids()).toEqual([]);
        TestBed.resetTestingModule();

        // No Xtream account at all: no way in to offer.
        const noAccount = await render(null, {}, []);
        expect(noAccount.find('new-titles-empty')).not.toBeNull();
        expect(noAccount.find('new-titles-empty-movies')).toBeNull();
    });

    it('in the phone app: the titles its data source holds, never the database; of a category hidden since, not even the last picture (4.68)', async () => {
        const phone = globalThis as { AuroraPhone?: unknown };
        phone.AuroraPhone = { tell: jest.fn() };
        try {
            const held = (
                rows: readonly ReturnType<typeof row>[],
                category_name: string
            ) => ({ rows, categories: [{ category_id: '40', category_name }] });
            let films = held([row(3, 40), row(1, 40)], 'FR | Films');
            getNewTitles.mockImplementation(async (_: string, type: string) =>
                type === 'movie' ? films : held([row(21, 40)], 'FR | Séries')
            );
            const page = await render({
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [1, 3], series: [21] }],
            });
            const ids = (shown: Pick<typeof page, 'grids'>) =>
                shown
                    .grids()
                    .map((grid) =>
                        grid.items().map((item) => item['xtream_id'])
                    );
            expect(ids(page)).toEqual([[3, 1], [21]]);
            expect(
                page.grids().map((grid) => grid.categoryNames()?.get('40'))
            ).toEqual(['FR | Films', 'FR | Séries']);
            page.fixture.destroy();

            const pictureOf = () => {
                const next = TestBed.createComponent(
                    XtreamNewTitlesPageComponent
                );
                next.detectChanges();
                const grids =
                    next.nativeElement.querySelectorAll('app-grid-list');
                next.destroy();
                return grids.length;
            };
            // Opened again, its first picture has them.
            expect(pictureOf()).toBe(2);
            keepPhoneCategories(localStorage, 'acc', 'movies', {
                hidden: [40],
                shownByHand: [],
            });
            films = held([], 'FR | Films');
            expect(pictureOf()).toBe(0);
            expect(ids(await page.visit())).toEqual([[21]]);
            expect(getContentByXtreamIds).not.toHaveBeenCalled();
        } finally {
            delete phone.AuroraPhone;
        }
    });

    // The lock of 5-NOUVEAUTES-PRETES-AVANT-LE-CLIC-F7: the page read its
    // titles once clicked, and its first cards waited for the database.
    describe('its titles, read before the click', () => {
        const ROWS = { 3: row(3, 40), 1: row(1, 40), 21: row(21, 50) };
        const settle = () => new Promise((done) => setTimeout(done, 0));

        /** Two films and a series, new at the update of `at`. */
        const keep = (at: number) =>
            localStorage.setItem(
                XTREAM_NEW_TITLES_LIST_KEY,
                JSON.stringify({
                    at,
                    accounts: [
                        { playlistId: 'acc', movies: [3, 1], series: [21] },
                    ],
                })
            );

        /** The app after its launch, with a list kept before or without. */
        async function resting(listed: boolean) {
            const { visit } = await render(null, ROWS);
            if (listed) keep(1);
            const rests: Array<() => void> = [];
            TestBed.inject(NewTitlesKept).follow(
                () => new Promise<void>((done) => rests.push(done))
            );
            /** The page rests: what waits for it goes. */
            const rest = async () => {
                rests.splice(0).forEach((done) => done());
                await settle();
            };
            const update = (at: number) => {
                keep(at);
                globalThis.dispatchEvent(
                    new Event(XTREAM_NEW_TITLES_LIST_EVENT)
                );
            };
            const shown = (page: Awaited<ReturnType<typeof visit>>) =>
                page
                    .grids()
                    .map((grid) =>
                        grid.items().map((item) => item['xtream_id'])
                    );
            return { visit, rest, update, shown };
        }

        it('those of the list there is, then of each update’s, at rest: the page opens on them, the database still silent', async () => {
            const { visit, rest, update, shown } = await resting(true);
            for (const at of [1, 2, 3]) {
                getContentByXtreamIds.mockClear();
                if (at > 1) update(at);
                await settle();
                expect(getContentByXtreamIds).not.toHaveBeenCalled();
                await rest();
                expect(getContentByXtreamIds).toHaveBeenCalledTimes(2);
            }

            getContentByXtreamIds.mockReturnValue(new Promise(() => undefined));
            expect(shown(await visit())).toEqual([[3, 1], [21]]);
            // Asked again all the same: it has the last word.
            expect(getContentByXtreamIds).toHaveBeenCalledTimes(4);
        });

        it('a click while they are read waits for that reading, never for a second one', async () => {
            const { visit, rest, update, shown } = await resting(false);
            await rest();
            expect(getContentByXtreamIds).not.toHaveBeenCalled();
            let answer: () => void = () => undefined;
            const gate = new Promise<void>((done) => (answer = done));
            const read = getContentByXtreamIds.getMockImplementation();
            getContentByXtreamIds.mockImplementation(async (...asked) => {
                await gate;
                return read?.(...asked);
            });
            update(1);
            await rest();
            const page = await visit();
            expect(shown(page)).toEqual([]);
            answer();
            await settle();
            page.fixture.detectChanges();
            expect(shown(page)).toEqual([[3, 1], [21]]);
            expect(getContentByXtreamIds).toHaveBeenCalledTimes(2);
        });

        it('a reading ahead that failed never says « nothing new »', async () => {
            const { visit, rest, update } = await resting(false);
            getContentByXtreamIds.mockRejectedValue(new Error('locked'));
            update(1);
            await rest();
            expect(getContentByXtreamIds).toHaveBeenCalledTimes(2);

            getContentByXtreamIds.mockReturnValue(new Promise(() => undefined));
            expect((await visit()).find('new-titles-empty')).toBeNull();
        });
    });

    // 5-NOUVEAUTES-F7 — the lock of the cause: the page built every card,
    // up to 600, before its first image.
    describe('the cards it builds first (5-NOUVEAUTES-F7)', () => {
        /** A page 1,000 px wide, 700 high: three rows of four posters. */
        const SHOWN = 12;
        const height = window.innerHeight;
        const idles = window as unknown as {
            requestIdleCallback?: unknown;
            cancelIdleCallback?: unknown;
        };
        let frames: Map<number, FrameRequestCallback>;
        let asked = 0;

        beforeEach(() => {
            frames = new Map();
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
                (callback) => {
                    frames.set(++asked, callback);
                    return asked;
                }
            );
            // One called off never comes.
            jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(
                (frame) => void frames.delete(frame)
            );
            jest.spyOn(
                HTMLElement.prototype,
                'clientWidth',
                'get'
            ).mockReturnValue(1000);
            setHeight(700);
        });

        afterEach(() => {
            jest.restoreAllMocks();
            setHeight(height);
            delete idles.requestIdleCallback;
            delete idles.cancelIdleCallback;
            document.documentElement.classList.remove('tv-shell');
        });

        function setHeight(value: number): void {
            Object.defineProperty(window, 'innerHeight', {
                configurable: true,
                writable: true,
                value,
            });
        }

        /** `films` films, then `shows` series. */
        async function open(films: number, shows: number) {
            const ids = (from: number, count: number) =>
                Array.from({ length: count }, (_, index) => from + index);
            const movies = ids(1, films);
            const series = ids(1001, shows);
            const page = await render(
                {
                    at: Date.now(),
                    accounts: [{ playlistId: 'acc', movies, series }],
                },
                Object.fromEntries(
                    [...movies, ...series].map((id) => [id, row(id, 40)])
                )
            );
            return { ...helped(page), visit: page.visit };
        }
        /** A visit, with what the tests below ask of it. */
        function helped(page: Awaited<ReturnType<typeof visit>>) {
            const ids = (from: number, count: number) =>
                Array.from({ length: count }, (_, index) => from + index);
            /** How many cards each grid holds, always its first titles. */
            const built = () =>
                page.grids().map((grid) => {
                    const from = grid.type() === 'series' ? 1001 : 1;
                    const shown = grid.items().map((item) => item['xtream_id']);
                    expect(shown).toEqual(ids(from, shown.length));
                    return [grid.type(), shown.length];
                });
            const press = (chip: string) => {
                page.find(`new-titles-chip-${chip}`)?.click();
                page.fixture.detectChanges();
            };
            return { ...page, built, press };
        }
        type Page = ReturnType<typeof helped>;

        /** The frame's callbacks, which run before the image is drawn. */
        function runFrame({ fixture }: Page): void {
            const due = Array.from(frames.values());
            frames.clear();
            due.forEach((frame) => frame(0));
            fixture.detectChanges();
        }
        async function drawImage(page: Page): Promise<void> {
            runFrame(page);
            await new Promise((done) => setTimeout(done, 0));
            page.fixture.detectChanges();
        }

        it('those its window shows, films first, then the others a few at a time, each lot after an image', async () => {
            const page = await open(20, 10);
            expect(page.built()).toEqual([['vod', SHOWN]]);
            // No title over nothing; the chips count every title.
            expect(page.find('new-titles-series')).toBeNull();
            for (const [chip, count] of [
                ['all', '30'],
                ['movies', '20'],
                ['series', '10'],
            ])
                expect(
                    page.find(`new-titles-chip-${chip}`)?.textContent
                ).toContain(count);

            runFrame(page);
            expect(page.built()).toEqual([['vod', SHOWN]]);
            await drawImage(page);
            expect(page.built()).toEqual([['vod', 20]]);
            await drawImage(page);
            expect(page.built()).toEqual([
                ['vod', 20],
                ['series', 8],
            ]);
            expect(page.find('new-titles-series')).not.toBeNull();
            await drawImage(page);
            await drawImage(page);
            expect(page.built()).toEqual([
                ['vod', 20],
                ['series', 10],
            ]);
        });

        it('a few films leave their room to the series, at once', async () => {
            const page = await open(2, 20);
            expect(page.built()).toEqual([
                ['vod', 2],
                ['series', SHOWN - 2],
            ]);
        });

        /** Every card on the page, those a chip hides too. */
        const cardsOf = ({ fixture }: Page) =>
            Array.from<HTMLElement>(
                fixture.nativeElement.querySelectorAll('mat-card')
            );

        // The lock of 5-NOUVEAUTES-TOUT-CARTES-GARDEES-F7: « Séries » took the
        // films away, and « Tout » built them all again.
        it('a chip only hides cards: those it brings back are the same, and a hidden kind gets no more', async () => {
            const page = await open(20, 30);
            const films = cardsOf(page);
            expect(films).toHaveLength(SHOWN);
            // The films hidden take no room of the series'.
            page.press('series');
            expect(page.built()).toEqual([['series', SHOWN]]);
            await drawImage(page);
            expect(page.built()).toEqual([['series', SHOWN + 8]]);
            expect(cardsOf(page)).toHaveLength(SHOWN + SHOWN + 8);

            page.press('all');
            expect(page.built()).toEqual([
                ['vod', SHOWN],
                ['series', SHOWN + 8],
            ]);
            const again = cardsOf(page);
            expect(films.every((film, at) => film === again[at])).toBe(true);

            // Films first, then the series; the films' grid reads nothing
            // again for a lot of theirs.
            await drawImage(page);
            const { items } = page.grids()[0];
            const drawn = items();
            await drawImage(page);
            expect(page.built()).toEqual([
                ['vod', 20],
                ['series', SHOWN + 16],
            ]);
            expect(items()).toBe(drawn);

            page.press('movies');
            await drawImage(page);
            expect(page.built()).toEqual([['vod', 20]]);
            expect(cardsOf(page)).toHaveLength(20 + SHOWN + 16);
        });

        it('waits for an idle moment, and leaves nothing behind when it goes', async () => {
            const idle = jest.fn().mockReturnValue(7);
            const cancel = jest.fn();
            idles.requestIdleCallback = idle;
            idles.cancelIdleCallback = cancel;
            const page = await open(20, 0);
            await drawImage(page);
            expect(page.built()).toEqual([['vod', SHOWN]]);
            expect(idle).toHaveBeenCalledTimes(1);
            idle.mock.calls[0][0]();
            page.fixture.detectChanges();
            expect(page.built()).toEqual([['vod', 20]]);
            TestBed.resetTestingModule();

            idle.mockClear();
            cancel.mockClear();
            const gone = await open(20, 0);
            await drawImage(gone);
            expect(idle).toHaveBeenCalledTimes(1);
            expect(cancel).not.toHaveBeenCalled();
            gone.fixture.destroy();
            expect(cancel).toHaveBeenCalledWith(7);
        });

        it('all of them at once on the TV, whose grid keeps its own rows', async () => {
            document.documentElement.classList.add('tv-shell');
            const page = await open(20, 10);
            expect(page.built()).toEqual([
                ['vod', 20],
                ['series', 10],
            ]);
            // A kind its chip hides leaves the page there.
            page.press('series');
            expect(page.built()).toEqual([['series', 10]]);
            expect(cardsOf(page)).toHaveLength(10);
        });

        /** Four posters a row, 300px a row; 160px above, 60px between. */
        function layOut(): void {
            jest.spyOn(
                HTMLElement.prototype,
                'getBoundingClientRect'
            ).mockImplementation(function (this: HTMLElement) {
                const grid = this.closest<HTMLElement>('.grid-list__grid');
                const root = grid?.closest<HTMLElement>('[ng-version]');
                if (!grid || !root)
                    return { top: 0, bottom: 700, height: 700 } as DOMRect;
                // Hidden: no box, no room.
                if (grid.closest('[hidden]'))
                    return { top: 0, bottom: 0, height: 0 } as DOMRect;
                let top = 160 - root.scrollTop;
                for (const each of Array.from(
                    root.querySelectorAll('.grid-list__grid')
                )) {
                    if (each === grid) break;
                    if (each.closest('[hidden]')) continue;
                    top += Math.ceil(each.children.length / 4) * 300 + 60;
                }
                const at = Array.from(grid.children).indexOf(this);
                top += Math.floor(at / 4) * 300;
                return {
                    top,
                    bottom: top + 284,
                    width: 234,
                    height: 284,
                } as DOMRect;
            });
        }
        /** Leaves the page `top` px down, then comes back to it. */
        async function leave(page: Page, top: number, back = true) {
            page.fixture.nativeElement.scrollTop = top;
            routerEvents.next(new NavigationStart(2, '/sheet'));
            page.fixture.destroy();
            trigger = back ? 'popstate' : 'imperative';
            return helped(await visit());
        }
        /** The same titles, of another update. */
        function updatedAt(at: number): void {
            const list = localStorage.getItem(XTREAM_NEW_TITLES_LIST_KEY) ?? '';
            localStorage.setItem(
                XTREAM_NEW_TITLES_LIST_KEY,
                JSON.stringify({ ...JSON.parse(list), at })
            );
        }
        const scrollTop = (page: Page): number =>
            page.fixture.nativeElement.scrollTop;
        const chosen = (page: Page) =>
            ['all', 'movies', 'series'].filter(
                (chip) =>
                    page
                        .find(`new-titles-chip-${chip}`)
                        ?.getAttribute('aria-selected') === 'true'
            );
        /** The page once every lot is drawn. */
        async function finished(page: Page): Promise<Page> {
            for (let lot = 0; lot < 15; lot += 1) await drawImage(page);
            return page;
        }
        async function whole(films: number, shows: number): Promise<Page> {
            const page = await open(films, shows);
            layOut();
            return finished(page);
        }

        // 5-NOUVEAUTES-RETOUR-EN-HAUT-F7
        it('a Back gives the page its place, in the very render that draws it', async () => {
            const page = await whole(60, 40);
            // The sixth row of films, 100px of it hidden above.
            const back = await leave(page, 160 + 5 * 300 + 100);
            // No image yet: the 20 films before it, then the window's rows
            // and the one cut at the top.
            expect(back.built()).toEqual([['vod', 20 + 4 * 4]]);
            expect(scrollTop(back)).toBe(160 + 5 * 300 + 100);
            await drawImage(back);
            expect(back.built()).toEqual([['vod', 20 + 4 * 4 + 8]]);

            back.press('series');
            const series = await leave(back, 160 + 2 * 300);
            expect(chosen(series)).toEqual(['series']);
            expect(series.built()).toEqual([['series', 8 + 4 * 4]]);
            expect(scrollTop(series)).toBe(160 + 2 * 300);
        });

        it('a series left at the top comes back there, the last films above it laid out first', async () => {
            const page = await whole(6, 40);
            const top = 160 + 2 * 300 + 60 + 3 * 300;
            const back = await leave(page, top);
            expect(scrollTop(back)).toBe(top);
            expect(back.built()).toEqual([
                ['vod', 6],
                ['series', 3 * 4 + 4 * 4],
            ]);
            const films = Array.from<HTMLElement>(
                back.fixture.nativeElement.querySelector('.grid-list__grid')
                    .children
            );
            expect(films.map((card) => card.style.contentVisibility)).toEqual(
                films.map(() => 'visible')
            );
        });

        it('a title gone since, or the page’s head: the same px', async () => {
            const page = await whole(60, 0);
            const head = await leave(page, 90);
            expect(scrollTop(head)).toBe(90);
            await finished(head);
            rule.mockResolvedValue(
                (_type: string, item: { xtream_id: number }) =>
                    item.xtream_id !== 21
            );
            const back = await leave(head, 160 + 5 * 300);
            expect(scrollTop(back)).toBe(160 + 5 * 300);
        });

        it('a new visit, new titles arrived since, the TV: the top, on « Tout »', async () => {
            const down = 160 + 5 * 300;
            const page = await whole(60, 40);
            page.press('movies');
            const again = await leave(page, down, false);
            expect([scrollTop(again), chosen(again)]).toEqual([0, ['all']]);

            again.press('movies');
            updatedAt(5);
            const newer = await leave(again, down);
            expect([scrollTop(newer), chosen(newer)]).toEqual([0, ['all']]);

            newer.press('movies');
            document.documentElement.classList.add('tv-shell');
            const tv = await leave(newer, down);
            expect([scrollTop(tv), chosen(tv)]).toEqual([0, ['all']]);
        });

        // The lock of 5-NOUVEAUTES-REVENUE-DES-LA-1RE-IMAGE-F4: a Back came
        // to an empty page, which waited for the database.
        it('a Back draws the titles it had, before the database, which has the last word', async () => {
            const down = 160 + 2 * 300;
            const page = await whole(60, 40);
            page.press('series');
            await finished(page);
            const read = getContentByXtreamIds.getMockImplementation();
            /** The database answers only once asked to. */
            const held = () => {
                let answer: () => void = () => undefined;
                const gate = new Promise<void>((done) => (answer = done));
                getContentByXtreamIds.mockImplementation(
                    async (...asked: unknown[]) => {
                        await gate;
                        return read?.(...asked);
                    }
                );
                return async (page: Page) => {
                    answer();
                    await new Promise((done) => setTimeout(done, 0));
                    page.fixture.detectChanges();
                };
            };

            let answers = held();
            const back = await leave(page, down);
            expect(chosen(back)).toEqual(['series']);
            expect(back.built()).toEqual([['series', 8 + 4 * 4]]);
            expect(scrollTop(back)).toBe(down);
            // The same titles: nothing is drawn again.
            const drawn = back.grids()[0].items();
            await answers(back);
            expect(back.grids()[0].items()).toBe(drawn);

            // The series gone since: their chip goes, the films are shown.
            answers = held();
            rule.mockResolvedValue((type: string) => type === 'movie');
            const gone = await leave(back, 0);
            expect(chosen(gone)).toEqual(['series']);
            await answers(gone);
            expect(chosen(gone)).toEqual([]);
            expect(gone.built().map(([type]) => type)).toEqual(['vod']);

            // « Français seul » or a category changed, another update, then its
            // account deleted: nothing it had is shown.
            let last = gone;
            const store = TestBed.inject(MockStore);
            for (const change of [
                () => (follows = 'on'),
                () => updatedAt(5),
                () => store.overrideSelector(selectAllPlaylistsMeta, []),
            ]) {
                change();
                store.refreshState();
                answers = held();
                last = await leave(last, 0);
                expect(last.grids()).toEqual([]);
                await answers(last);
                expect(last.built().map(([type]) => type)).toEqual(['vod']);
            }
        });

        it('a second Back pressed while the titles load leaves the place as it was', async () => {
            const down = 160 + 5 * 300;
            const page = await whole(60, 40);
            page.fixture.nativeElement.scrollTop = down;
            routerEvents.next(new NavigationStart(2, '/sheet'));
            page.fixture.destroy();
            trigger = 'popstate';
            // Nothing of it is kept: « Français seul » changed.
            follows = 'on';
            const loading = TestBed.createComponent(
                XtreamNewTitlesPageComponent
            );
            loading.detectChanges();
            routerEvents.next(new NavigationStart(3, '/dashboard'));
            loading.destroy();
            // Its titles, read once it is gone, ask nothing of it.
            expect(() =>
                loading.componentInstance['left'].giveBack()
            ).not.toThrow();
            expect(scrollTop(helped(await visit()))).toBe(down);
        });

        it.each([
            // The PC: full screen and the first window, then very small
            // posters, and large ones.
            [1920, 945, 172, 27],
            [1280, 656, 172, 12],
            [1920, 945, 112, 70],
            [1920, 945, 220, 21],
            // A phone wears its own sizes, whatever the setting.
            [390, 700, 220, 12],
            // The size not read; a page not laid out yet.
            [1920, 945, NaN, 27],
            [0, 945, 172, Infinity],
        ])(
            'a page %i px wide, %i high, with %i px posters shows %d cards at the most',
            (width, room, cover, shown) => {
                expect(newTitlesOnScreen(width, room, cover)).toBe(shown);
            }
        );

        it('knows the sizes the sheets give the page and its cards', () => {
            const sheet = (path: string) =>
                readFileSync(resolve(__dirname, path), 'utf8').replace(
                    /\s+/g,
                    ' '
                );
            const grid =
                '../../../../../shared/ui/src/lib/components/grid-list';
            const page = sheet('xtream-new-titles-page.component.scss');
            const pc = sheet(`${grid}/grid-list-aurora.scss`);
            const phone = sheet(`${grid}/grid-list-phone.scss`);
            const sizes = NEW_TITLES_SIZES;

            // Its own height, never its cards': the wheel lays out this page
            // alone (5-MOLETTE-NOUVEAUTES-GRILLE-ENTIERE-F3).
            expect(page).toContain(
                ':host { display: block; height: 100%; overflow-y: auto; contain: strict; }'
            );
            expect(page).toContain('.new-titles { padding: 20px 40px 40px;');
            expect(page).toContain('h1 { margin: 0; font-size: 28px;');
            expect(page).toContain('margin: 24px 0 13px;');
            expect(page).toContain('h3 { margin: 0; font-size: 18px;');
            expect([sizes.sides, sizes.above]).toEqual([80, 103]);
            const held = sheet('xtream-new-titles-page-phone.scss');
            expect(held).toContain('.new-titles { padding: 8px 16px 24px; }');
            expect(held).toContain('h1 { font-size: 30px;');
            expect([sizes.phoneSides, sizes.phoneAbove]).toEqual([32, 93]);

            expect(pc).toContain(
                `minmax(var(--cover-rail-width, ${sizes.cover}px), 1fr) );`
            );
            expect(pc).toContain(`gap: ${sizes.gap}px; }`);
            expect(pc).toContain(
                '.title { margin-top: 6px; padding: 0; text-align: start; font-size: 13px; line-height: 1.35;'
            );
            expect(sizes.name).toBe(6 + Math.floor(13 * 1.35));

            expect(phone).toContain(
                `minmax(${sizes.phoneCover}px, 1fr)); gap: 14px ${sizes.phoneGap}px;`
            );
        });
    });
});
