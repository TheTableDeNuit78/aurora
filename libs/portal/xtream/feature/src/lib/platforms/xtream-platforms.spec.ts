import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    type PlatformTitle,
    type PlatformTitles,
    PlatformTitlesService,
} from './platform-titles.service';
import { createXtreamPlatforms, rankPlatformTitles } from './xtream-platforms';

const film = (xtream_id: number, title: string, category_id = '1') => ({
    xtream_id,
    title,
    category_id,
});
const named = (title: string, year: number | null = null): PlatformTitle => ({
    title,
    year,
});
const NETFLIX = { key: 'netflix', label: 'Netflix', ids: [8] };
const DISNEY = { key: 'disney', label: 'Disney+', ids: [337] };

describe('rankPlatformTitles', () => {
    const streams = [
        film(1, 'EN - Dune (2021) 4K'),
        film(2, 'Dune (1984)'),
        film(3, 'FR - Dune (2021)'),
        film(4, 'Wednesday'),
        film(5, 'Heat 1995'),
    ];

    it('ranks every copy of a title, never the film of another year', () => {
        expect([
            ...rankPlatformTitles(streams, [
                named('Heat', 1995),
                named('Absent'),
                named('Dune', 2021),
            ]),
        ]).toEqual([
            [5, 0],
            [1, 2],
            [3, 2],
        ]);
    });

    it('puts the titles that follow after those already placed', () => {
        const before = { ranks: new Map([[4, 0]]), count: 100 };
        expect([
            ...rankPlatformTitles(
                streams,
                [named('Wednesday'), named('Heat', 1995)],
                before
            ),
        ]).toEqual([
            [4, 0],
            [5, 101],
        ]);
        expect(before.ranks.size).toBe(1);
    });

    it('looks for the original name only when the French one finds nothing', () => {
        const series = { title: 'Mercredi', originalTitle: 'Wednesday' };
        expect([
            ...rankPlatformTitles(streams, [
                { ...series, year: 2022 },
                { title: 'Heat', originalTitle: 'Dune', year: null },
            ]),
        ]).toEqual([
            [4, 0],
            [5, 1],
        ]);
    });
});

// Idea 65 (Hugo, 22 Dec 2026, #2548).
describe('createXtreamPlatforms', () => {
    const type = signal('vod');
    const vod = signal<object[]>([]);
    const visibleCount = signal(2);
    const filter = signal<{
        key: string;
        ranks: ReadonlyMap<number, number>;
    } | null>(null);
    const store = {
        selectedContentType: type,
        vodStreams: vod,
        serialStreams: signal<object[]>([]),
        visibleCount,
        selectItemsFromSelectedCategory: computed(() =>
            vod().filter(
                (row) =>
                    filter()?.ranks.has(
                        (row as { xtream_id: number }).xtream_id
                    ) ?? true
            )
        ),
        platformFilter: filter,
        setPlatformFilter: (next: ReturnType<typeof filter>) =>
            filter.set(next),
    };
    /** TMDB's answers, one per ask, given when the test says. */
    let asks: {
        batch: number;
        key: string;
        give(answer: PlatformTitles): void;
        refuse(): void;
    }[];
    let enabled: boolean;
    /** TMDB's list of the platforms, given at once unless a test says. */
    let listing: () => Promise<(typeof NETFLIX)[]>;
    let platforms: ReturnType<typeof createXtreamPlatforms>;

    /** Lets the promises land, then the effects they wake. */
    const settle = async () => {
        for (let turn = 0; turn < 3; turn += 1) {
            await Promise.resolve();
            TestBed.tick();
        }
    };
    const build = () => {
        platforms = TestBed.runInInjectionContext(() =>
            createXtreamPlatforms(store)
        );
        TestBed.tick();
    };
    const create = async () => {
        build();
        await settle();
    };

    beforeEach(async () => {
        asks = [];
        enabled = true;
        listing = async () => [NETFLIX, DISNEY];
        type.set('vod');
        filter.set(null);
        visibleCount.set(2);
        vod.set([film(1, 'Un'), film(2, 'Deux'), film(3, 'Trois')]);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlatformTitlesService,
                    useValue: {
                        available: () => enabled,
                        platforms: () => listing(),
                        titles: (
                            _kind: string,
                            platform: typeof NETFLIX,
                            batch: number
                        ) =>
                            new Promise<PlatformTitles>((give, refuse) =>
                                asks.push({
                                    batch,
                                    key: platform.key,
                                    give,
                                    refuse: () => refuse(new Error('429')),
                                })
                            ),
                    },
                },
            ],
        });
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('offers nothing without TMDB, nor on Direct', async () => {
        enabled = false;
        await create();
        expect(platforms.options()).toEqual([]);
        platforms.chooseOnceListed('netflix');
        expect(platforms.searching()).toBe(false);

        enabled = true;
        type.set('live');
        await create();
        expect(platforms.options()).toEqual([]);

        type.set('vod');
        await settle();
        expect(platforms.options()).toEqual([NETFLIX, DISNEY]);
    });

    it('shows the platform’s titles, and asks for more only while the list is short', async () => {
        await create();
        platforms.choose('netflix');
        expect(platforms.chosen()).toEqual(NETFLIX);
        expect(platforms.searching()).toBe(true);
        expect(asks).toHaveLength(1);

        // One title of three found: shorter than the window, so the rest.
        asks[0].give({ titles: [named('Trois')], more: true });
        await settle();
        expect([...(filter()?.ranks ?? [])]).toEqual([[3, 0]]);
        expect(platforms.searching()).toBe(false);
        expect(platforms.appending()).toBe(true);
        expect(asks.map(({ batch }) => batch)).toEqual([0, 1]);

        asks[1].give({ titles: [named('Un'), named('Deux')], more: true });
        await settle();
        expect([...(filter()?.ranks ?? [])]).toEqual([
            [3, 0],
            [1, 1],
            [2, 2],
        ]);
        // Longer than the window: TMDB is left alone until it grows.
        expect(asks).toHaveLength(2);
        expect(platforms.more()).toBe(true);

        visibleCount.set(4);
        await settle();
        expect(asks).toHaveLength(3);
        asks[2].give({ titles: [], more: false });
        await settle();
        expect(asks).toHaveLength(3);
        expect(platforms.more()).toBe(false);
    });

    it('says TMDB’s silence, and asks the same titles again', async () => {
        await create();
        platforms.choose('netflix');
        asks[0].refuse();
        await settle();
        expect(platforms.failed()).toBe(true);
        expect(platforms.appendFailed()).toBe(false);
        expect(asks).toHaveLength(1);

        platforms.retry();
        expect(platforms.failed()).toBe(false);
        asks[1].give({ titles: [named('Un')], more: true });
        await settle();
        asks[2].refuse();
        await settle();
        expect(platforms.failed()).toBe(false);
        expect(platforms.appendFailed()).toBe(true);
        expect(asks.map(({ batch }) => batch)).toEqual([0, 0, 1]);
    });

    it('drops the answer of a platform left meanwhile', async () => {
        await create();
        platforms.choose('netflix');
        platforms.choose('disney');
        asks[0].give({ titles: [named('Un')], more: false });
        await settle();
        expect(filter()).toEqual({ key: 'disney', ranks: new Map() });

        platforms.choose(null);
        asks[1].give({ titles: [named('Deux')], more: false });
        await settle();
        expect(filter()).toBeNull();
        expect(platforms.chosen()).toBeNull();
    });

    it('matches the titles again when the account’s films change', async () => {
        await create();
        platforms.choose('netflix');
        asks[0].give({ titles: [named('Quatre')], more: false });
        await settle();
        expect(filter()?.ranks.size).toBe(0);

        vod.set([film(9, 'Quatre')]);
        await settle();
        expect([...(filter()?.ranks ?? [])]).toEqual([[9, 0]]);
    });

    // APK-MOBILE.md, 4.46: the phone app, opened again, asks for the platform
    // it had before TMDB has named any.
    it('chooses the platform asked for as soon as TMDB names it', async () => {
        jest.useFakeTimers();
        build();
        platforms.chooseOnceListed('netflix');
        TestBed.tick();
        expect(platforms.searching()).toBe(true);
        expect(platforms.wanted()).toBe('netflix');
        expect(platforms.chosen()).toBeNull();

        await settle();
        expect(platforms.chosen()).toEqual(NETFLIX);
        asks[0].give({ titles: [named('Deux')], more: false });
        await settle();
        // Its eight seconds are over: it stays.
        jest.advanceTimersByTime(8000);
        expect([...(filter()?.ranks ?? [])]).toEqual([[2, 0]]);
        expect(platforms.searching()).toBe(false);
        expect(platforms.wanted()).toBe('netflix');
    });

    it.each([
        'refuses',
        'says nothing for 8 s',
        'names those of another screen',
    ])('shows every title once TMDB %s', async (how) => {
        jest.useFakeTimers();
        listing = () =>
            new Promise((_, refuse) => {
                if (how === 'refuses') refuse(new Error('429'));
            });
        build();
        platforms.chooseOnceListed('netflix');
        jest.advanceTimersByTime(7999);
        TestBed.tick();
        expect(platforms.searching()).toBe(true);

        if (how === 'says nothing for 8 s') jest.advanceTimersByTime(1);
        if (how === 'names those of another screen') type.set('series');
        await settle();
        expect(platforms.searching()).toBe(false);
        expect(platforms.wanted()).toBeNull();
        expect(filter()).toBeNull();
    });

    it('forgets a filter kept by the store from a page gone', async () => {
        filter.set({ key: 'netflix', ranks: new Map([[1, 0]]) });
        await create();
        platforms.restore();
        expect(filter()).toBeNull();

        platforms.choose('netflix');
        platforms.restore();
        expect(filter()?.key).toBe('netflix');
    });
});
