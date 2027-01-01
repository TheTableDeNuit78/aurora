import { ApplicationRef, Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    NavigationStart,
    Router,
    type Event as RouterEvent,
} from '@angular/router';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { DataService, SettingsStore } from '@iptvnator/services';
import { MiniPlayerService } from '@iptvnator/ui/playback';
import { TranslateModule } from '@ngx-translate/core';
import Hls from 'hls.js';
import type { Subject } from 'rxjs';
import { rehearseGrid } from './grid-rehearsal';
import { drawGridAhead, drawPlayerAhead } from './load-bar-pages';
import { rehearsePlayer } from './player-rehearsal';

// 5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3: the first page of titles of a session
// took twice the time of the next ones. It is drawn once at rest instead:
// nobody may see it, hear it, reach it or wait for it, and nothing of it is
// left. 5-FICHE-PREMIER-FILM-OUVERT-120MS-F5: so is the player, for the first
// film, with no film in it. 5-TEL-OUVRIR-CHAINE-LENT-F5: and, on a phone, a
// channel's.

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

    describe('on a phone, a channel’s player after it', () => {
        const kept = Object.getOwnPropertyDescriptor(window, 'matchMedia');
        const html = document.documentElement;

        beforeEach(() => {
            Object.defineProperty(window, 'matchMedia', {
                configurable: true,
                writable: true,
                value: (media: string) => ({
                    media,
                    matches: media.includes('(hover: none)'),
                    addEventListener: jest.fn(),
                    removeEventListener: jest.fn(),
                    addListener: jest.fn(),
                    removeListener: jest.fn(),
                }),
            });
        });

        afterEach(() => {
            if (kept) Object.defineProperty(window, 'matchMedia', kept);
            else Reflect.deleteProperty(window, 'matchMedia');
        });

        it('draws it as the phone has it, beside the page, tells nobody, and leaves nothing', async () => {
            const before = page();
            const beside = Array.from(html.children);
            const app = TestBed.inject(ApplicationRef);
            const views = app.viewCount;
            // The app's own: lent a player nobody asked for, it would write its
            // step in the page's history and take Android's back.
            const mini = TestBed.inject(MiniPlayerService);
            const told = (
                ['open', 'release', 'holdBack', 'shrink', 'expand'] as const
            ).map((name) => jest.spyOn(mini, name));
            // Kept here and checked after: whatever throws in a step is dropped.
            const steps: {
                box: HTMLElement | null;
                parent: HTMLElement | null;
                phone: boolean;
                name: boolean;
                controls: boolean;
                live: boolean;
            }[] = [];

            await rehearsePlayer(TestBed.inject(Injector), async () => {
                const there = box();
                const big = there?.querySelector('.live-player-phone');
                steps.push({
                    box: there,
                    parent: there?.parentElement ?? null,
                    phone: !!big,
                    name: !!big?.textContent?.includes('Aurora'),
                    controls: !!there?.querySelector('app-player-controls'),
                    live: !!there?.querySelector(
                        '.player-controls__live-badge'
                    ),
                });
            });

            // The film's, then the channel's. The rules that look for a big
            // player look in the page's body: they never see this one.
            expect(
                steps.map(({ parent, phone, name, controls, live }) => [
                    parent,
                    phone,
                    name,
                    controls,
                    live,
                ])
            ).toEqual([
                [null, false, false, false, false],
                [document.body, false, false, false, false],
                [document.body, false, false, true, false],
                [null, false, false, false, false],
                [html, false, false, false, false],
                [html, true, true, true, true],
            ]);
            for (const { box } of steps.slice(4)) {
                expect(box?.hasAttribute('inert')).toBe(true);
                expect(box?.getAttribute('aria-hidden')).toBe('true');
                expect(box?.style.visibility).toBe('hidden');
                expect(box?.style.contain).toBe('strict');
            }
            for (const asked of told) expect(asked).not.toHaveBeenCalled();
            for (const video of videosMade()) {
                expect(video.getAttribute('src')).toBeNull();
                expect(video.querySelector('source')).toBeNull();
            }
            expect(filmsLoaded).toEqual([]);
            expect(play).not.toHaveBeenCalled();
            expect(page()).toEqual(before);
            expect(Array.from(html.children)).toEqual(beside);
            expect(app.viewCount).toBe(views);
        });

        it('builds the channels’ engine once meanwhile, on no page, and asks nothing of it', async () => {
            const draw = () =>
                rehearsePlayer(TestBed.inject(Injector), async () => undefined);
            jest.spyOn(Hls, 'isSupported').mockReturnValue(true);
            const onThePage: boolean[] = [];
            jest.spyOn(Hls.prototype, 'attachMedia').mockImplementation(
                (media) => {
                    onThePage.push((media as HTMLMediaElement).isConnected);
                }
            );
            const asked = jest.spyOn(Hls.prototype, 'loadSource');
            const gone = jest.spyOn(Hls.prototype, 'destroy');

            await draw();
            expect(onThePage).toEqual([false]);
            expect(asked).not.toHaveBeenCalled();
            expect(gone).toHaveBeenCalledTimes(1);

            // On a PC, none.
            window.matchMedia = ((media: string) => ({
                media,
                matches: false,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            })) as unknown as typeof window.matchMedia;
            await draw();
            expect(onThePage).toEqual([false]);
        });

        it.each([
            [2, 'no second one once he clicked'],
            [5, 'gone as soon as he clicks'],
        ])('stops at moment %i: %s', async (last) => {
            const clicks = TestBed.inject(Router)
                .events as Subject<RouterEvent>;
            const there: boolean[] = [];
            await rehearsePlayer(TestBed.inject(Injector), async () => {
                there.push(!!box());
                if (there.length === last) {
                    clicks.next(new NavigationStart(1, '/workspace'));
                    there.push(!!box());
                }
            });

            expect(there).toHaveLength(last + 1);
            expect(there.slice(-2)).toEqual([true, false]);
        });

        it.each([5, 6])(
            'drops whatever goes wrong at moment %i, its box taken away',
            async (last) => {
                const beside = Array.from(html.children);
                let moments = 0;
                await expect(
                    rehearsePlayer(TestBed.inject(Injector), async () => {
                        moments += 1;
                        if (moments === last) throw new Error('no idle moment');
                    })
                ).resolves.toBeUndefined();

                expect(moments).toBe(last);
                expect(Array.from(html.children)).toEqual(beside);
            }
        );
    });
});
