import { effect, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { cardTitleTranslation } from '@iptvnator/shared/interfaces';
import { PhoneCardNames } from './phone-card-names';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbCardNamesTick } from './tmdb-card-names-tick';
import {
    TMDB_CARD_POSTER_BASE,
    TmdbCardPostersService,
    TmdbCardTitlesService,
} from './tmdb-card-titles.service';
import { TmdbMatchService } from './tmdb-match.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { tellTmdbSheetName } from './tmdb-sheet-names';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Long enough for a screen of cards to be asked, and the answers kept. */
const SOON = 20_000;
const UNKNOWN = 'FR - Inconnu (2020)';
/** Another copy of it. */
const COPY = 'VF - Inconnu (2020)';

const card = (n: number) => `FR - Film ${n} (2020)`;
const french = (n: number) => `Le film ${n}`;
/** A name as the phone keeps it. */
const kept = (n: number, more: object = {}) => ({
    type: 'movie',
    title: card(n),
    at: Date.now(),
    tmdbId: n,
    name: french(n),
    poster: `/${n}.jpg`,
    ...more,
});

// The mobile app, 4.32: « Les titres et affiches TMDB des cartes, seulement
// pour ce qui est à l'écran ». The phone alone, without a PC (Hugo, 23 Dec
// 2026 at 03:22), by the real services; only TMDB and the base are played.
describe('PhoneCardNames', () => {
    const page = globalThis as { AuroraPhone?: object };
    const enabled = signal(true);
    const clears = signal(0);
    /** What the phone keeps from one opening to the next. */
    let base: Map<string, string>;
    let searchMovie: jest.Mock;
    let getMovieSummary: jest.Mock;
    const cache = { clears, get: jest.fn(), set: jest.fn() };

    /** The films TMDB was asked for, in order. */
    const asked = (): number[] =>
        searchMovie.mock.calls.map(([title]) => Number(title.slice(5)));
    /** The one row the app reads when it opens. */
    const seed = (payload: string) =>
        base.set('movie,cardNames,fr-FR', payload);
    const rows = (): { title: string }[] =>
        JSON.parse(base.get('movie,cardNames,fr-FR') ?? '[]');
    const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
    const posters = () => TestBed.inject(TmdbCardPostersService);
    const poster = (n: number) => posters().posterOf(card(n), 'movie');
    const draw = (...films: (number | string)[]) => {
        for (const film of films)
            posters().drawn(
                typeof film === 'string' ? film : card(film),
                'movie',
                null
            );
    };
    const range = (first: number, last: number) =>
        Array.from({ length: last - first + 1 }, (_, index) => first + index);
    const define = (target: object, name: string, value: unknown) =>
        Object.defineProperty(target, name, { configurable: true, value });
    const back = () => document.dispatchEvent(new Event('visibilitychange'));

    /** The app opened, closed first if it was. */
    async function open(before: () => void = () => undefined): Promise<void> {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => enabled(),
                        language: () => 'fr-FR',
                        apiKey: () => 'key',
                    },
                },
                {
                    provide: TmdbApiService,
                    useValue: { searchMovie, getMovieSummary },
                },
                { provide: TmdbCacheService, useValue: cache },
            ],
        });
        before();
        void TestBed.inject(TmdbCardTitlesService).start();
        TestBed.tick();
        await wait(0);
        TestBed.tick();
    }

    beforeEach(() => {
        jest.useFakeTimers();
        page.AuroraPhone = { tell: () => undefined };
        enabled.set(true);
        clears.set(0);
        base = new Map();
        cache.get.mockReset().mockImplementation(async (...key: string[]) => {
            const payload = base.get(key.join());
            return payload === undefined ? null : { payload };
        });
        cache.set
            .mockReset()
            .mockImplementation(
                async ({ mediaType, lookupKey, language, payload }) =>
                    void base.set(
                        [mediaType, lookupKey, language].join(),
                        payload
                    )
            );
        searchMovie = jest.fn(async (title: string) => {
            const n = Number(/^Film (\d+)$/.exec(title)?.[1]);
            return n
                ? [
                      {
                          id: n,
                          title: french(n),
                          original_title: title,
                          release_date: '2020-05-01',
                          poster_path: `/${n}.jpg`,
                      },
                  ]
                : [];
        });
        getMovieSummary = jest.fn(async (id: number) => ({
            id,
            title: french(id),
            poster_path: `/${id}.jpg`,
        }));
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        delete page.AuroraPhone;
        Reflect.deleteProperty(document, 'hidden');
        Reflect.deleteProperty(navigator, 'onLine');
        localStorage.clear();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('names the cards it draws, once the app is open, and no other', async () => {
        await open();
        draw(1, 2);
        await wait(2_400);
        expect(asked()).toEqual([]);
        await wait(300);
        expect(asked()).toEqual([1, 2]);
        expect(cardTitleTranslation(card(1))).toBe(french(1));
        expect(cardTitleTranslation(card(3))).toBeNull();

        // Later, soon after they are drawn; those that wear theirs, no more.
        await wait(MINUTE);
        draw(1, 3);
        await wait(600);
        expect(asked()).toEqual([1, 2]);
        await wait(200);
        expect(asked()).toEqual([1, 2, 3]);
        expect(cardTitleTranslation(card(3))).toBe(french(3));
    });

    it('asks for the latest drawn first, eight at a time, in the order of the screen', async () => {
        await open();
        draw(...range(1, 20));
        // Two of the first eight are asked: he scrolls, 20 is still there.
        await wait(2_560);
        expect(asked()).toEqual([1, 2]);
        draw(21, 22, 20);
        await wait(SOON);
        expect(asked()).toEqual([
            ...range(1, 8),
            ...[21, 22, 20],
            ...range(9, 19),
        ]);
    });

    it('names the cards drawn before it started', async () => {
        await open(() =>
            TestBed.runInInjectionContext(() => effect(() => draw(1)))
        );
        await wait(SOON);
        expect(asked()).toEqual([1]);
    });

    it('wears the kept names at once at the next opening, and asks for nothing again', async () => {
        await open();
        draw(1, UNKNOWN);
        await wait(SOON);
        const before = searchMovie.mock.calls.length;

        await open();
        expect(cardTitleTranslation(card(1))).toBe(french(1));
        draw(1, UNKNOWN);
        await wait(SOON);
        expect(searchMovie).toHaveBeenCalledTimes(before);
    });

    it('asks for no name it keeps, when its cards come before the kept names', async () => {
        seed(JSON.stringify([kept(1)]));
        const read = cache.get.getMockImplementation();
        cache.get.mockImplementation(async (...key: string[]) => {
            await new Promise((resolve) => setTimeout(resolve, 1_000));
            return read?.(...key);
        });
        await open();
        draw(1, 2);
        await wait(SOON);
        expect(asked()).toEqual([2]);
        expect(cardTitleTranslation(card(1))).toBe(french(1));
    });

    it.each([
        ['a name for 30 days', card(1), 30 * DAY],
        ['a title TMDB does not know for 7 days', UNKNOWN, 7 * DAY],
    ])('keeps %s', async (_, title, ms) => {
        await open();
        draw(title);
        await wait(SOON);
        const before = searchMovie.mock.calls.length;

        jest.setSystemTime(Date.now() + ms - MINUTE);
        await open();
        draw(title);
        await wait(SOON);
        expect(searchMovie).toHaveBeenCalledTimes(before);

        jest.setSystemTime(Date.now() + MINUTE);
        await open();
        draw(title);
        await wait(SOON);
        expect(searchMovie.mock.calls.length).toBeGreaterThan(before);
    });

    it.each<[string, (stopped: boolean) => void, () => void]>([
        ['the screen is off', (off) => define(document, 'hidden', off), back],
        [
            'there is no network',
            (none) => define(navigator, 'onLine', !none),
            () => window.dispatchEvent(new Event('online')),
        ],
        [
            "Android's data saver is on",
            // The app says it: its page's `navigator.connection` does not.
            (saving) =>
                Object.assign(page.AuroraPhone ?? {}, {
                    network: {
                        state: 'internet',
                        counted: true,
                        abroad: false,
                        saving,
                    },
                }),
            back,
        ],
        [
            'the phone is calm',
            (calm) => {
                Object.assign(page.AuroraPhone ?? {}, { calm });
                window.dispatchEvent(
                    new CustomEvent('aurora:app', { detail: { order: 'calm' } })
                );
            },
            back,
        ],
    ])(
        'asks for nothing while %s, then for the cards that wait',
        async (_, stop, over) => {
            await open();
            stop(true);
            draw(1);
            await wait(SOON);
            expect(asked()).toEqual([]);

            stop(false);
            over();
            await wait(SOON);
            expect(asked()).toEqual([1]);
        }
    );

    it('asks once TMDB is switched on, for the cards already drawn', async () => {
        enabled.set(false);
        await open();
        draw(1);
        await wait(SOON);
        expect(asked()).toEqual([]);

        enabled.set(true);
        TestBed.tick();
        await wait(SOON);
        expect(cardTitleTranslation(card(1))).toBe(french(1));
    });

    it('never sorts a grid again under the finger when a name comes', async () => {
        await open();
        const { version } = TestBed.inject(TmdbCardNamesTick);
        const before = version();
        draw(1);
        await wait(SOON);
        expect(cardTitleTranslation(card(1))).toBe(french(1));
        expect(version()).toBe(before);
    });

    it('lends the poster it keeps to a card whose own broke, and asks for none again', async () => {
        await open();
        expect(poster(1)).toBeUndefined();
        draw(1);
        await wait(SOON);
        expect(poster(1)).toBe(`${TMDB_CARD_POSTER_BASE}/1.jpg`);

        await open();
        poster(1);
        await wait(0);
        expect(poster(1)).toBe(`${TMDB_CARD_POSTER_BASE}/1.jpg`);
        expect(asked()).toEqual([1]);
        expect(getMovieSummary).not.toHaveBeenCalled();
    });

    it('wears the name a sheet read, the poster of its match kept, a missing one asked by its number, once', async () => {
        seed(
            JSON.stringify([
                kept(1, { name: null }),
                kept(2, { name: null, poster: undefined }),
            ])
        );
        await open();
        const { version } = TestBed.inject(TmdbCardNamesTick);
        const before = version();
        for (const n of [1, 2])
            tellTmdbSheetName(
                'movie',
                card(n),
                { id: n, title: french(n), original_title: `Film ${n}` },
                'fr-FR'
            );
        await wait(0);
        expect(cardTitleTranslation(card(1))).toBe(french(1));
        expect(cardTitleTranslation(card(2))).toBe(french(2));
        expect(version()).toBe(before);

        for (let opening = 1; opening <= 2; opening++) {
            poster(1);
            poster(2);
            await wait(SOON);
            expect(poster(1)).toBe(`${TMDB_CARD_POSTER_BASE}/1.jpg`);
            expect(poster(2)).toBe(`${TMDB_CARD_POSTER_BASE}/2.jpg`);
            await open();
        }
        expect(getMovieSummary.mock.calls.map(([id]) => id)).toEqual([2]);
        expect(asked()).toEqual([]);
    });

    it('follows the title he chooses on a sheet, its other copies too, and keeps it', async () => {
        await open();
        draw(UNKNOWN, COPY);
        await wait(SOON);
        await new TmdbMatchService().save(
            {
                provider: 'xtream',
                playlistId: 'source-a',
                mediaType: 'movie',
                itemId: '7',
                title: UNKNOWN,
            },
            { mode: 'manual', tmdbId: 9, title: french(9) }
        );
        await wait(SOON);
        expect(cardTitleTranslation(UNKNOWN)).toBe(french(9));
        expect(cardTitleTranslation(COPY)).toBe(french(9));
        await open();
        expect(cardTitleTranslation(UNKNOWN)).toBe(french(9));
    });

    it('writes them together two seconds after the last, at once when the app leaves the screen', async () => {
        await open();
        // Two groups of eight, one after the other.
        draw(...range(1, 16));
        await wait(4_900);
        expect(asked()).toHaveLength(16);
        expect(cache.set).not.toHaveBeenCalled();
        await wait(1_000);
        expect(cache.set).toHaveBeenCalledTimes(1);
        expect(rows()).toHaveLength(16);

        draw(17);
        await wait(1_000);
        define(document, 'hidden', true);
        back();
        expect(rows()).toHaveLength(17);
        // Nothing new: nothing written.
        back();
        await wait(SOON);
        expect(cache.set).toHaveBeenCalledTimes(2);
    });

    it('forgets them with « Vider le cache TMDB », even those about to be written', async () => {
        await open();
        draw(1);
        await wait(3_000);
        expect(cardTitleTranslation(card(1))).toBe(french(1));

        clears.set(1);
        TestBed.tick();
        expect(cardTitleTranslation(card(1))).toBeNull();
        await wait(SOON);
        expect(base.size).toBe(0);
        draw(1);
        await wait(SOON);
        expect(asked()).toEqual([1, 1]);
    });

    it('keeps 5,000 names, the longest ago asked gone first', async () => {
        const old = { at: Date.now() - 31 * DAY };
        seed(
            JSON.stringify(
                range(1, 5_000).map((n) => kept(n, n === 1 ? old : {}))
            )
        );
        await open();
        // The first one, too old, is asked again: the second is now the oldest.
        draw(1, 5_001);
        await wait(SOON);
        const titles = rows().map(({ title }) => title);
        expect(titles).toHaveLength(5_000);
        expect(titles[0]).toBe(card(3));
        expect(titles.slice(-2)).toEqual([card(1), card(5_001)]);
    });

    it('asks for what the screen shows: the cards gone past dropped, the top of a long list first', async () => {
        define(navigator, 'onLine', false);
        await open();
        draw(...range(1, 10));
        await wait(SOON);
        draw(...range(101, 135));
        await wait(SOON);
        define(navigator, 'onLine', true);
        draw(101);
        await wait(SOON);
        // The last five of the ten gone past had room left.
        expect(asked().sort((a, b) => a - b)).toEqual([
            ...range(6, 10),
            ...range(101, 135),
        ]);

        searchMovie.mockClear();
        draw(...range(201, 350));
        await wait(SOON);
        expect(asked()).toEqual(range(201, 240));
    });

    it('asks with the poster of the provider only when it is TMDB’s own', async () => {
        const read = { get: async () => null, set: async () => undefined };
        const names = new PhoneCardNames(read, posters(), () => false);
        const tmdb = 'https://image.tmdb.org/t/p/w600_and_h900_bestv2/a.jpg';
        posters().drawn('', 'movie', tmdb);
        posters().drawn(card(1), 'movie', tmdb);
        posters().drawn('FR - Dark', 'series', 'http://p.example/dark.jpg');
        await expect(names.dbGetTmdbCardTitleCandidates()).resolves.toEqual([
            { title: card(1), type: 'movie', providerPoster: tmdb },
            { title: 'FR - Dark', type: 'series', providerPoster: null },
        ]);
    });

    it('goes on from a damaged row, and without a base that can be read or written', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation();
        seed(JSON.stringify([null, { title: 3 }, kept(1)]));
        await open();
        expect(cardTitleTranslation(card(1))).toBe(french(1));
        expect(warn).not.toHaveBeenCalled();

        seed('[{"type":"movie"');
        await open();
        draw(1);
        await wait(SOON);
        expect(cardTitleTranslation(card(1))).toBe(french(1));
        expect(rows()).toHaveLength(1);
        expect(warn).toHaveBeenCalledTimes(1);

        cache.set.mockRejectedValue(new Error('refused'));
        draw(2);
        await wait(SOON);
        expect(cardTitleTranslation(card(2))).toBe(french(2));
        expect(warn).toHaveBeenCalledTimes(2);
    });

    it('asks for nothing in a browser', async () => {
        delete page.AuroraPhone;
        await open();
        draw(1);
        await wait(SOON);
        expect(asked()).toEqual([]);
        expect(cache.get).not.toHaveBeenCalled();
    });
});
