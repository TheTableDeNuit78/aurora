import { ApplicationRef, Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    NavigationStart,
    Router,
    type Event as RouterEvent,
} from '@angular/router';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    DataService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { TranslateModule } from '@ngx-translate/core';
import type { Subject } from 'rxjs';
import { rehearseCategoryDialog } from './category-management-dialog/category-dialog-rehearsal';
import { rehearseGrid } from './grid-rehearsal';
import {
    drawCategoriesAhead,
    drawGridAhead,
    drawPlayerAhead,
} from './load-bar-pages';
import { rehearsePlayer } from './player-rehearsal';

// 5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3: the first page of titles of a session
// took twice the time of the next ones. It is drawn once at rest instead:
// nobody may see it, hear it, reach it or wait for it, and nothing of it is
// left. 5-FICHE-PREMIER-FILM-OUVERT-120MS-F5: so is the player, for the first
// film, with no film in it. 5-TEL-FILMS-BOITE-CATEGORIES-177MS-F6: and a
// phone's « Catégories à afficher », on made-up categories.

/**
 * The page, without what the tooltips and the screen reader's voice keep on
 * it: one empty box each, for the whole app.
 */
const page = () =>
    Array.from(document.body.children).filter(
        (part) =>
            !part.matches(
                '.cdk-describedby-message-container, .cdk-live-announcer-element:empty'
            )
    );

/** The phone app says whether it is hot or short of battery (4.76). */
const phone = globalThis as { AuroraPhone?: unknown };
const sayCalm = (calm: boolean) => {
    phone.AuroraPhone = { tell: jest.fn(), calm };
    window.dispatchEvent(
        new CustomEvent('aurora:app', { detail: { order: 'calm' } })
    );
};
const aWhile = async () => {
    for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
};

describe("Films' page drawn once before the first click", () => {
    const cards = () =>
        Array.from(document.querySelectorAll<HTMLElement>('mat-card'));
    /** Which made-up title a card shows. */
    const titleOf = (card?: HTMLElement) =>
        /Aurora \d+/.exec(card?.textContent ?? '')?.[0];
    let made: jest.SpyInstance;
    /** Every card made since the test began, still on the page or not. */
    const cardsMade = () =>
        made.mock.results
            .map(({ value }) => value as HTMLElement)
            .filter(({ localName }) => localName === 'mat-card');

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [{ provide: SettingsStore, useValue: {} }],
        });
        made = jest.spyOn(document, 'createElement');
    });

    afterEach(() => {
        jest.restoreAllMocks();
        document.documentElement.classList.remove('tv-shell');
        document
            .querySelector('app-category-content-view, app-grid-list')
            ?.remove();
    });

    it('draws one card, a whole list, then another, out of sight and of reach, and leaves nothing', async () => {
        const before = page();
        const app = TestBed.inject(ApplicationRef);
        const views = app.viewCount;
        const attached = jest.spyOn(app, 'attachView');
        // The shell's: a page there lays the categories out beside it.
        const shell = TestBed.inject(CatalogShowcaseLayoutService);
        // Kept here and checked after: whatever throws in a step is dropped.
        const steps: {
            cards: number;
            first: string | undefined;
            boxes: (HTMLElement | null)[];
            onThePage: boolean;
            pictures: string[];
            toolbar: boolean;
            grid: boolean;
            shellMoved: boolean;
        }[] = [];

        await rehearseGrid(TestBed.inject(Injector), async () => {
            const drawn = cards();
            const boxes = new Set(
                drawn.map((card) =>
                    card.closest<HTMLElement>('[aria-hidden="true"]')
                )
            );
            steps.push({
                cards: drawn.length,
                first: titleOf(drawn[0]),
                boxes: [...boxes],
                onThePage: [...boxes].every(
                    (box) => box?.parentElement === document.body
                ),
                pictures: Array.from(
                    document.querySelectorAll('mat-card img'),
                    (picture) => picture.getAttribute('src') ?? ''
                ),
                toolbar: !!document.querySelector(
                    '[data-rehearsal] .catalog-showcase-header .catalog-list-search'
                ),
                grid: !!document.querySelector(
                    '[data-rehearsal] app-grid-list'
                ),
                shellMoved: shell.active(),
            });
        });

        // The whole page, a part at a time: its toolbar and its grid in one
        // moment took 88 ms on a slow machine.
        expect(
            steps.map(({ toolbar, grid, cards }) => [toolbar, grid, cards])
        ).toEqual([
            [false, false, 0],
            [false, false, 0],
            [true, false, 0],
            [true, true, 0],
            [true, true, 1],
            [true, true, 40],
        ]);
        expect(steps.filter((step) => step.shellMoved)).toEqual([]);
        for (const { first, boxes, onThePage, pictures } of steps.slice(4)) {
            expect(first).toBe('Aurora 0');
            expect(boxes).toHaveLength(1);
            expect(onThePage).toBe(true);
            const [box] = boxes;
            expect(box?.inert).toBe(true);
            expect(box?.style.visibility).toBe('hidden');
            expect(box?.style.position).toBe('fixed');
            // What tells the grid and the header that it is no page of his.
            expect(box?.dataset['rehearsal']).toBe('');
            expect(box?.localName).not.toBe('app-category-content-view');
            // No picture is asked of anyone.
            expect(pictures.length).toBeGreaterThan(0);
            expect(pictures.filter((src) => !/^data:/.test(src))).toEqual([]);
        }
        // The last list was written into the very same cards.
        expect(cardsMade()).toHaveLength(40);
        expect(titleOf(cardsMade()[1])).toBe('Aurora 41');
        expect(cards()).toEqual([]);
        expect(page()).toEqual(before);
        expect(app.viewCount).toBe(views);
        // Thrown away, not only put aside: its memory goes too.
        expect(attached.mock.calls.map(([view]) => view.destroyed)).toEqual([
            true,
        ]);
    });

    it.each(['app-grid-list', 'app-category-content-view'])(
        'stops as soon as he has opened a page of titles (%s)',
        async (part) => {
            let moments = 0;
            await rehearseGrid(TestBed.inject(Injector), async () => {
                moments += 1;
                if (moments === 5) {
                    document.body.append(document.createElement(part));
                }
            });

            expect(moments).toBe(5);
            expect(cardsMade()).toHaveLength(1);
            expect(cards()).toEqual([]);
        }
    );

    it('leaves the page as soon as he clicks, before the one he asked for', async () => {
        const clicks = TestBed.inject(Router).events as Subject<RouterEvent>;
        const boxes: Element[][] = [];
        const look = () =>
            boxes.push(
                Array.from(document.querySelectorAll('[data-rehearsal]'))
            );
        await rehearseGrid(TestBed.inject(Injector), async () => {
            look();
            if (boxes.length === 5) {
                clicks.next(new NavigationStart(1, '/workspace'));
                look();
            }
        });

        expect(boxes.map((found) => found.length)).toEqual([0, 1, 1, 1, 1, 0]);
        expect(cardsMade()).toHaveLength(1);
        expect(cards()).toEqual([]);
        // Nothing of it follows his next clicks: the box would stay in memory.
        const removed = jest.spyOn(boxes[1][0], 'remove');
        clicks.next(new NavigationStart(2, '/workspace'));
        expect(removed).not.toHaveBeenCalled();
    });

    // At the second moment, its page is made but not the app's yet.
    it.each([
        [2, 0],
        [5, 1],
    ])(
        'drops whatever goes wrong at moment %i, its box taken away',
        async (last, drawn) => {
            const before = page();
            let moments = 0;
            const failing = rehearseGrid(TestBed.inject(Injector), async () => {
                moments += 1;
                if (moments === last) throw new Error('no idle moment left');
            });

            await expect(failing).resolves.toBeUndefined();
            expect(cardsMade()).toHaveLength(drawn);
            expect(page()).toEqual(before);
        }
    );

    it('is asked for at rest on the PC and the phone, never on the TV', async () => {
        document.documentElement.classList.add('tv-shell');
        await drawGridAhead(TestBed.inject(Injector));
        expect(cardsMade()).toEqual([]);

        document.documentElement.classList.remove('tv-shell');
        await drawGridAhead(TestBed.inject(Injector));
        expect(cardsMade()).toHaveLength(40);
        expect(cards()).toEqual([]);

        // A phone hot or short of battery: later (the mobile app, 4.76).
        made.mockClear();
        try {
            sayCalm(true);
            const drawing = drawGridAhead(TestBed.inject(Injector));
            await aWhile();
            expect(cardsMade()).toEqual([]);
            sayCalm(false);
            delete phone.AuroraPhone;
            await drawing;
            expect(cardsMade()).toHaveLength(40);
        } finally {
            delete phone.AuroraPhone;
        }
    });
});

describe('The player drawn once before the first film', () => {
    const box = () => document.querySelector<HTMLElement>('[data-rehearsal]');
    let made: jest.SpyInstance;
    /** Every picture made since the test began, still on the page or not. */
    const videosMade = () =>
        made.mock.results
            .map(({ value }) => value as HTMLElement)
            .filter(
                (part): part is HTMLVideoElement => part.localName === 'video'
            );
    /** Closed, a player empties its video with one `load()`, no film in it. */
    let filmsLoaded: string[];
    let play: jest.SpyInstance;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                { provide: SettingsStore, useValue: {} },
                { provide: DataService, useValue: { sendIpcEvent: jest.fn() } },
            ],
        });
        made = jest.spyOn(document, 'createElement');
        filmsLoaded = [];
        jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(
            function (this: HTMLMediaElement) {
                const film =
                    this.getAttribute('src') ??
                    this.querySelector('source')?.getAttribute('src');
                if (film) filmsLoaded.push(film);
            }
        );
        play = jest
            .spyOn(HTMLMediaElement.prototype, 'play')
            .mockResolvedValue(undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        Reflect.deleteProperty(navigator, 'mediaSession');
        document.documentElement.classList.remove('tv-shell');
        document
            .querySelector('app-web-player-view, app-html-video-player')
            ?.remove();
    });

    it('draws it with its controls, out of sight and of reach, with no film, and leaves nothing', async () => {
        const before = page();
        const app = TestBed.inject(ApplicationRef);
        const views = app.viewCount;
        // What plays meanwhile keeps its media keys, and Android's buttons.
        const mediaKeys = { setActionHandler: jest.fn(), metadata: 'his film' };
        Object.defineProperty(navigator, 'mediaSession', {
            configurable: true,
            value: mediaKeys,
        });
        // Kept here and checked after: whatever throws in a step is dropped.
        const steps: {
            box: HTMLElement | null;
            onThePage: boolean;
            controls: boolean;
            keyTaken: boolean;
        }[] = [];

        await rehearsePlayer(TestBed.inject(Injector), async () => {
            const key = new KeyboardEvent('keydown', {
                key: ' ',
                code: 'Space',
                bubbles: true,
                cancelable: true,
            });
            document.body.dispatchEvent(key);
            steps.push({
                box: box(),
                onThePage: box()?.parentElement === document.body,
                controls: !!box()?.querySelector('app-player-controls'),
                keyTaken: key.defaultPrevented,
            });
        });

        expect(steps.map(({ box, controls }) => [!!box, controls])).toEqual([
            [false, false],
            [true, false],
            [true, true],
        ]);
        for (const { box, onThePage } of steps.slice(1)) {
            expect(onThePage).toBe(true);
            expect(box?.hasAttribute('inert')).toBe(true);
            expect(box?.getAttribute('aria-hidden')).toBe('true');
            expect(box?.style.visibility).toBe('hidden');
            expect(box?.style.position).toBe('fixed');
            // No player of his: nothing that looks for one finds it.
            expect(
                box?.matches('app-web-player-view, app-html-video-player')
            ).toBe(false);
        }
        // His keys stay his.
        expect(steps.map(({ keyTaken }) => keyTaken)).toEqual([
            false,
            false,
            false,
        ]);
        expect(mediaKeys.setActionHandler).not.toHaveBeenCalled();
        expect(mediaKeys.metadata).toBe('his film');
        // No film is asked of anyone.
        expect(videosMade().length).toBeGreaterThan(0);
        for (const video of videosMade()) {
            expect(video.getAttribute('src')).toBeNull();
            expect(video.querySelector('source')).toBeNull();
        }
        expect(filmsLoaded).toEqual([]);
        expect(play).not.toHaveBeenCalled();
        expect(page()).toEqual(before);
        expect(app.viewCount).toBe(views);
    });

    it.each(['app-web-player-view', 'app-html-video-player'])(
        'stops as soon as his own player is there (%s)',
        async (part) => {
            let moments = 0;
            await rehearsePlayer(TestBed.inject(Injector), async () => {
                moments += 1;
                if (moments === 2) {
                    document.body.append(document.createElement(part));
                }
            });

            expect(moments).toBe(2);
            expect(box()).toBeNull();
        }
    );

    it('leaves the page as soon as he clicks, before what he asked for', async () => {
        const clicks = TestBed.inject(Router).events as Subject<RouterEvent>;
        const there: boolean[] = [];
        await rehearsePlayer(TestBed.inject(Injector), async () => {
            there.push(!!box());
            if (there.length === 2) {
                clicks.next(new NavigationStart(1, '/workspace'));
                there.push(!!box());
            }
        });

        expect(there).toEqual([false, true, false]);
    });

    it.each([2, 3])(
        'drops whatever goes wrong at moment %i, its box taken away',
        async (last) => {
            const before = page();
            let moments = 0;
            const failing = rehearsePlayer(
                TestBed.inject(Injector),
                async () => {
                    moments += 1;
                    if (moments === last) throw new Error('no idle moment');
                }
            );

            await expect(failing).resolves.toBeUndefined();
            expect(page()).toEqual(before);
        }
    );

    it('is asked for at rest on the PC and the phone, never on the TV', async () => {
        const now = () => Promise.resolve();
        document.documentElement.classList.add('tv-shell');
        await drawPlayerAhead(TestBed.inject(Injector), now);
        expect(videosMade()).toEqual([]);

        document.documentElement.classList.remove('tv-shell');
        await drawPlayerAhead(TestBed.inject(Injector), now);
        expect(videosMade().length).toBeGreaterThan(0);
        expect(box()).toBeNull();

        // A phone hot or short of battery: later, as the grid.
        made.mockClear();
        try {
            sayCalm(true);
            const drawing = drawPlayerAhead(TestBed.inject(Injector), now);
            await aWhile();
            expect(videosMade()).toEqual([]);
            sayCalm(false);
            delete phone.AuroraPhone;
            await drawing;
            expect(videosMade().length).toBeGreaterThan(0);
        } finally {
            delete phone.AuroraPhone;
        }
    });
});

describe('« Catégories à afficher » drawn once before the first tap', () => {
    const box = () => document.querySelector<HTMLElement>('[data-rehearsal]');
    const inBox = (part: string) => box()?.querySelectorAll(part).length ?? 0;
    /** What the click would put back before its first image: the sheets. */
    const sheets = () =>
        ['.mat-mdc-dialog-surface', '.mat-mdc-checkbox'].filter((part) =>
            Array.from(document.head.querySelectorAll('style')).some((sheet) =>
                sheet.textContent?.includes(part)
            )
        );
    const now = () => Promise.resolve();
    const runtime = { supportsXtreamSqliteDataSource: false };
    /** The account's lists: made only if somebody asks for them. */
    const account = jest.fn(() => ({}));
    let made: jest.SpyInstance;
    /** Every box to check made since the test began, still there or not. */
    const checksMade = () =>
        made.mock.results.filter(
            ({ value }) => (value as HTMLElement).localName === 'mat-checkbox'
        ).length;

    beforeEach(() => {
        account.mockClear();
        runtime.supportsXtreamSqliteDataSource = false;
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                { provide: SettingsStore, useValue: {} },
                { provide: DatabaseService, useValue: {} },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: XTREAM_DATA_SOURCE, useFactory: account },
            ],
        });
        made = jest.spyOn(document, 'createElement');
    });

    afterEach(() => {
        jest.restoreAllMocks();
        document.documentElement.classList.remove('tv-shell');
        document.querySelector('mat-dialog-container')?.remove();
    });

    it('draws its frame, one category, then each kind of row, out of sight and of reach, and leaves only its sheets', async () => {
        const before = page();
        const app = TestBed.inject(ApplicationRef);
        const views = app.viewCount;
        const focused = document.activeElement;
        expect(sheets()).toEqual([]);
        // Kept here and checked after: whatever throws in a step is dropped.
        const steps: {
            box: HTMLElement | null;
            onThePage: boolean;
            drawn: number[];
        }[] = [];

        await rehearseCategoryDialog(TestBed.inject(Injector), async () => {
            steps.push({
                box: box(),
                onThePage: box()?.parentElement === document.body,
                drawn: [
                    inBox('.mat-mdc-dialog-surface'),
                    inBox('.mat-mdc-dialog-surface .search-inline'),
                    inBox('.category-tag-head'),
                    inBox('.category-item'),
                    inBox('.category-language'),
                ],
            });
        });

        // Material's frame, its search and its buttons, then the list: one
        // moment for each.
        expect(steps.map(({ drawn }) => drawn)).toEqual([
            [0, 0, 0, 0, 0],
            [1, 0, 0, 0, 0],
            [1, 0, 0, 0, 0],
            [1, 1, 0, 1, 0],
            [1, 1, 2, 9, 3],
        ]);
        expect(steps[0].box).toBeNull();
        for (const { box, onThePage } of steps.slice(1)) {
            expect(onThePage).toBe(true);
            expect(box?.hasAttribute('inert')).toBe(true);
            expect(box?.getAttribute('aria-hidden')).toBe('true');
            expect(box?.style.visibility).toBe('hidden');
            expect(box?.style.position).toBe('fixed');
            // No dialog of his: nothing that looks for one finds it.
            expect(box?.localName).toBe('div');
            expect(box?.hasAttribute('role')).toBe(false);
            expect(box?.querySelector('[role="dialog"]')).toBeNull();
        }
        // Nothing is asked of his account, nor moved under his finger.
        expect(account).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(focused);
        expect(page()).toEqual(before);
        expect(app.viewCount).toBe(views);
        // The first dialog finds them there, its page's style worked out.
        expect(sheets()).toEqual([
            '.mat-mdc-dialog-surface',
            '.mat-mdc-checkbox',
        ]);
    });

    // Its frame alone, then its rows drawn too.
    it.each([2, 5])(
        'stops as soon as a dialog of his is there, at moment %i',
        async (last) => {
            let moments = 0;
            await rehearseCategoryDialog(TestBed.inject(Injector), async () => {
                moments += 1;
                if (moments === last) {
                    document.body.append(
                        document.createElement('mat-dialog-container')
                    );
                }
            });

            expect(moments).toBe(last);
            expect(box()).toBeNull();
            // Given up on the way: nothing of it stays, not even its sheets.
            expect(sheets()).toEqual([]);
        }
    );

    it('leaves the page as soon as he goes elsewhere', async () => {
        const clicks = TestBed.inject(Router).events as Subject<RouterEvent>;
        const there: boolean[] = [];
        await rehearseCategoryDialog(TestBed.inject(Injector), async () => {
            there.push(!!box());
            if (there.length === 3) {
                clicks.next(new NavigationStart(1, '/workspace'));
                there.push(!!box());
            }
        });

        expect(there).toEqual([false, true, true, false]);
    });

    it.each([2, 3, 5])(
        'drops whatever goes wrong at moment %i, its box taken away',
        async (last) => {
            const before = page();
            let moments = 0;
            const failing = rehearseCategoryDialog(
                TestBed.inject(Injector),
                async () => {
                    moments += 1;
                    if (moments === last) throw new Error('no idle moment');
                }
            );

            await expect(failing).resolves.toBeUndefined();
            expect(page()).toEqual(before);
        }
    );

    it('is asked for at rest on a phone, never on the PC nor on the TV', async () => {
        const draw = () => drawCategoriesAhead(TestBed.inject(Injector), now);
        runtime.supportsXtreamSqliteDataSource = true;
        await draw();
        runtime.supportsXtreamSqliteDataSource = false;
        document.documentElement.classList.add('tv-shell');
        await draw();
        expect(checksMade()).toBe(0);

        document.documentElement.classList.remove('tv-shell');
        await draw();
        expect(checksMade()).toBeGreaterThan(9);
        expect(box()).toBeNull();

        // A phone hot or short of battery: later, as the grid.
        made.mockClear();
        try {
            sayCalm(true);
            const drawing = draw();
            await aWhile();
            expect(checksMade()).toBe(0);
            sayCalm(false);
            delete phone.AuroraPhone;
            await drawing;
            expect(checksMade()).toBeGreaterThan(9);
        } finally {
            delete phone.AuroraPhone;
        }
    });
});
