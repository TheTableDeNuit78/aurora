import { liveChannelKey, type LiveLineRow } from './live-version-lines.util';
import {
    channelNamesRead,
    isStreamingPlatformCategoryName,
    readChannelNamesAhead,
    isSunkLiveCategoryName,
    isUltraHdName,
    mostlySunkLiveCategoryIds,
    multipliedChannelKey,
    sinkStreamingPlatformChannels,
    sinkStreamingPlatforms,
} from './streaming-platforms.util';

describe('streaming platforms (C84 A)', () => {
    it("takes each platform's category of Hugo's account", () => {
        for (const name of [
            '|EU| DISNEY+ PPV',
            '|EU| FRANCE NETFLIX 24/7',
            '|AR| STARZPLAY / AD SPORTS',
            '|AR| STARZ MOVIES',
            '|AR| AMAZON PRIME',
            '|AR| HBO',
            '|AR| HULU',
            '|DE| AMAZON PRIME WIMBLEDON PPV',
            '|PL| MAX PPV',
            '|UK| DISCOVERY+ PPV',
            '|NA| USA HBO MAX NETWORK',
            '|NA| USA PEACOCK NETWORK',
            '|NA| USA PARAMOUNT+',
            'Disney Plus',
            'Prime Video',
            'Apple TV+',
        ]) {
            expect([name, isStreamingPlatformCategoryName(name)]).toEqual([
                name,
                true,
            ]);
        }
    });

    it('leaves the TV categories and the sports services alone', () => {
        for (const name of [
            '|EU| FRANCE CANAL+ LIVE',
            '|EU| FRANCE DAZN PPV',
            '|DE| DAZN PRIME',
            '|AR| WATCHBOX 4K',
            '|NA| USA MOVIES',
            'Cinemax',
            'Paramount Network',
            'Discovery Channel',
            'Disney Channel',
            'Maxi Kids',
            '',
            undefined,
        ]) {
            expect([name, isStreamingPlatformCategoryName(name)]).toEqual([
                name,
                false,
            ]);
        }
    });

    it('puts the picked items last, each side in its order', () => {
        expect(
            sinkStreamingPlatforms([1, 2, 3, 4, 5, 6], (n) => n % 3 === 1)
        ).toEqual([2, 3, 5, 6, 1, 4]);
    });

    it('gives back the same array when nothing moves', () => {
        const items = [1, 2, 3];
        expect(sinkStreamingPlatforms(items, () => false)).toBe(items);
        expect(sinkStreamingPlatforms(items, () => true)).toBe(items);
    });

    it("sinks the channels of the platforms' categories, by category id or id", () => {
        const categories = [
            { category_id: '1', category_name: '|FR| GENERAL' },
            { category_id: 2, category_name: '|EU| DISNEY+ PPV' },
            { id: 3, name: '|UK| NETFLIX PPV' },
            { category_id: 4, category_name: '|US| HBO' },
        ];
        const channels = [
            { name: 'DISNEY+ 1', category_id: '2' },
            { name: 'TF1', category_id: 1 },
            { name: 'NETFLIX 1', category_id: 3 },
            { name: 'France 2', category_id: '1' },
            { name: 'DISNEY+ 2', category_id: 2 },
            { name: 'HBO', category_id: '4' },
            { name: 'Lost', category_id: undefined },
        ];
        expect(
            sinkStreamingPlatformChannels(channels, categories).map(
                (channel) => channel.name
            )
        ).toEqual([
            'TF1',
            'France 2',
            'Lost',
            'DISNEY+ 1',
            'NETFLIX 1',
            'DISNEY+ 2',
            'HBO',
        ]);
    });

    it('keeps the list when no category is a platform', () => {
        const channels = [{ category_id: 1 }, { category_id: 2 }];
        expect(
            sinkStreamingPlatformChannels(channels, [
                { category_id: 1, category_name: 'News' },
            ])
        ).toBe(channels);
    });
});

describe('the 4K and the multiplied channels (1-m, Hugo 27 Nov 2026 at 02:38)', () => {
    const run = (name: string, from: number, to: number, category = 1) =>
        Array.from({ length: to - from + 1 }, (_, i) => ({
            title: `${name} ${from + i}`,
            category_id: category,
        }));
    const titles = (list: readonly { title?: string }[]) =>
        list.map((channel) => channel.title);
    const NEWS = [
        { category_id: 1, category_name: '|FR| GENERAL' },
        { category_id: 2, category_name: '|FR| SPORT' },
        { category_id: 3, category_name: '4K UHD' },
    ];

    it('reads 4K, 8K and UHD as words of their own', () => {
        for (const name of [
            'FR - TF1 4K',
            'TF1 UHD/4K',
            '|EU| FRANCE 4K',
            'BEIN 8K',
            'CANAL+ ᵁᴴᴰ',
            '4K UHD',
        ]) {
            expect([name, isUltraHdName(name)]).toEqual([name, true]);
        }
        for (const name of [
            'TF1 HD',
            'UHDTV',
            'K4K',
            'FR - 4KIDS',
            '',
            undefined,
        ]) {
            expect([name, isUltraHdName(name)]).toEqual([name, false]);
        }
    });

    it('sinks the 4K categories with the platforms, not the others', () => {
        expect(isSunkLiveCategoryName('|AR| WATCHBOX 4K')).toBe(true);
        expect(isSunkLiveCategoryName('|EU| DISNEY+ PPV')).toBe(true);
        expect(isSunkLiveCategoryName('|FR| GENERAL')).toBe(false);
    });

    it("reads a channel's run and number, its tag, notes and quality words off", () => {
        expect(multipliedChannelKey('FR| DISNEY+ 12 FHD')).toEqual({
            run: 'disney+',
            number: 12,
        });
        expect(multipliedChannelKey('(AU) ESPN PLAY 1 (D)')).toEqual({
            run: 'espn play',
            number: 1,
        });
        expect(multipliedChannelKey('8K - BEIN SPORTS 1 ᴴᴰ')).toEqual({
            run: 'bein sports',
            number: 1,
        });
        expect(multipliedChannelKey('|4K| SKY PRIMAFILA 3 UHD')).toEqual({
            run: 'sky primafila',
            number: 3,
        });
        expect(multipliedChannelKey('FR - L’ÉQUIPE LIVE  1 FHD')).toEqual({
            run: 'fr - l’équipe live',
            number: 1,
        });
        expect(multipliedChannelKey('UK - SKY 2 50 FPS')).toEqual({
            run: 'uk - sky',
            number: 2,
        });
        expect(multipliedChannelKey('EVENTS | 01')).toEqual({
            run: 'events |',
            number: 1,
        });
    });

    it('sees no number in a counter, a year, a name glued to its quality, or a name without digits', () => {
        for (const name of [
            'Performance Live 000001',
            'FR - JO 2021',
            'DISNEY+ 12FHD',
            'X 1 HD/4K',
            'FR - TF1 HEVC x',
            'FR - ARTE',
            '',
        ]) {
            expect([name, multipliedChannelKey(name)]).toEqual([name, null]);
        }
    });

    it('sinks the 4K channels and the runs of 10 numbers or more in « Tout », each side in its order', () => {
        const channels = [
            { title: 'FR - TF1 4K', category_id: 1 },
            { title: 'FR - TF1', category_id: 1 },
            ...run('FR| DISNEY+', 1, 10, 2),
            ...run('BEIN SPORTS', 1, 9, 2),
            { title: 'FR - M6', category_id: 1 },
        ];
        const out = sinkStreamingPlatformChannels(channels, NEWS);
        expect(titles(out)).toEqual([
            'FR - TF1',
            ...titles(run('BEIN SPORTS', 1, 9)),
            'FR - M6',
            'FR - TF1 4K',
            ...titles(run('FR| DISNEY+', 1, 10)),
        ]);
    });

    it('counts distinct numbers: a run sent twice is no longer for it', () => {
        const twice = [
            ...run('SKY', 1, 5, 1),
            ...run('SKY', 1, 5, 2),
            { title: 'ARTE', category_id: 1 },
        ];
        expect(sinkStreamingPlatformChannels(twice, NEWS)).toBe(twice);
    });

    it('moves nothing inside one category, nor when nothing goes down', () => {
        const one = [
            { title: 'FR - TF1 4K', category_id: 1 },
            ...run('DISNEY+', 1, 12, 1),
        ];
        expect(sinkStreamingPlatformChannels(one, NEWS)).toBe(one);
        const plain = [
            { title: 'FR - TF1', category_id: 1 },
            { title: 'FR - M6', category_id: 2 },
        ];
        expect(sinkStreamingPlatformChannels(plain, NEWS)).toBe(plain);
    });

    it('sinks the channels of a 4K category', () => {
        const channels = [
            { title: 'NATURE', category_id: 3 },
            { title: 'FR - TF1', category_id: 1 },
        ];
        expect(titles(sinkStreamingPlatformChannels(channels, NEWS))).toEqual([
            'FR - TF1',
            'NATURE',
        ]);
    });

    it('gives the same order on every call: the cached reading changes nothing', () => {
        const channels = [
            ...run('DAZN', 1, 12, 2),
            { title: 'FR - TF1', category_id: 1 },
            ...run('DAZN', 13, 14, 1),
        ];
        const first = titles(sinkStreamingPlatformChannels(channels, NEWS));
        const second = titles(
            sinkStreamingPlatformChannels([...channels], NEWS)
        );
        const fewer = titles(
            sinkStreamingPlatformChannels(channels.slice(5), NEWS)
        );
        expect(second).toEqual(first);
        expect(first[0]).toBe('FR - TF1');
        // 9 numbers left (6 to 14): the run is no longer multiplied there.
        expect(fewer).toEqual(titles(channels.slice(5)));
    });
});

// The speed lock of « Tout » (1-m; CLAUDE.md, « Chaque lenteur baissée reçoit
// un verrou »): its first sort read 21 735 names of Hugo's account, 24-29 ms
// against 4-5 ms before (notes/fenetre-1-26nov/1-m/ab-4.txt). The names are
// read ahead, in the idle moments; the sort then reads none of them again.
describe('the names read ahead (1-m, the lock of « Tout »)', () => {
    type Idle = (idle: { timeRemaining(): number }) => void;
    const scope = globalThis as { requestIdleCallback?: (run: Idle) => number };
    let idleQueue: Idle[] = [];
    // The browser's idle moments, one at a time: each with `ms` to spare.
    const runIdle = (ms: number) => {
        while (idleQueue.length)
            idleQueue.shift()?.({ timeRemaining: () => ms });
    };
    const runOneIdle = () => idleQueue.shift()?.({ timeRemaining: () => 0 });
    const NEWS = [
        { category_id: 1, category_name: '|FR| GENERAL' },
        { category_id: 2, category_name: '|FR| SPORT' },
    ];
    // One name in three without a digit nor « UHD » (known without the
    // cache); the others each their own, numbered, FHD or 4K.
    const list = (tag: string, length: number) =>
        Array.from({ length }, (_, i) => ({
            title:
                i % 3 === 0
                    ? `${tag} PLAIN CHANNEL`
                    : `${tag} SPORT ${i} ${i % 2 ? 'FHD' : '4K'}`,
            category_id: (i % 2) + 1,
        }));
    const numbered = (from: number, to: number) => {
        let count = 0;
        for (let i = from; i < to; i++) if (i % 3 !== 0) count++;
        return count;
    };

    beforeEach(() => {
        idleQueue = [];
        scope.requestIdleCallback = (run) => idleQueue.push(run);
    });
    afterEach(() => {
        delete scope.requestIdleCallback;
        jest.useRealTimers();
    });

    it('reads every name in the idle moments, and the sort then reads none', () => {
        const channels = list('AHEAD-A', 3000);
        const before = channelNamesRead();
        readChannelNamesAhead(channels);
        expect(channelNamesRead()).toBe(before);
        runIdle(50);
        const read = channelNamesRead();
        expect(read - before).toBe(numbered(0, 3000));
        const sorted = sinkStreamingPlatformChannels(channels, NEWS);
        expect(channelNamesRead()).toBe(read);
        expect(sorted).toHaveLength(3000);
        // Nor does « Tout » as it joins a channel's versions (idea 44): a
        // name changed since is not reread.
        channels[1].title = 'CHANGED SINCE';
        expect(liveChannelKey(channels[1] as unknown as LiveLineRow)).toBe(
            '#2|ahead-a sport 1'
        );
    });

    it('reads 250 names per idle moment, and a newer list stops the older one', () => {
        const before = channelNamesRead();
        readChannelNamesAhead(list('AHEAD-B', 3000));
        runOneIdle();
        expect(channelNamesRead() - before).toBe(numbered(0, 250));
        // The older list's next slice is waiting; the newer list wins.
        readChannelNamesAhead(list('AHEAD-C', 900));
        runIdle(50);
        expect(channelNamesRead() - before).toBe(
            numbered(0, 250) + numbered(0, 900)
        );
    });

    it('without idle moments (Safari, jest), reads in short timed slices — and sorts the same', () => {
        delete scope.requestIdleCallback;
        jest.useFakeTimers();
        const cold = sinkStreamingPlatformChannels(list('AHEAD-D', 1200), NEWS);
        const before = channelNamesRead();
        readChannelNamesAhead(list('AHEAD-E', 1200));
        jest.runAllTimers();
        expect(channelNamesRead() - before).toBe(numbered(0, 1200));
        const warm = sinkStreamingPlatformChannels(list('AHEAD-E', 1200), NEWS);
        expect(warm.map((c) => c.title.replace('AHEAD-E', ''))).toEqual(
            cold.map((c) => c.title.replace('AHEAD-D', ''))
        );
    });

    it("counts Direct's mostly sunk categories once every name is read (C155 b2), not at Direct's entry", () => {
        const channels = [
            ...Array.from({ length: 10 }, (_, i) => ({
                title: `AHEAD-F EVENT ${i + 1}`,
                category_id: 31,
            })),
            { title: 'AHEAD-F NEWS', category_id: 32 },
        ];
        readChannelNamesAhead(channels);
        runIdle(50);
        // Worked out in the idle moment: a name changed since is not reread.
        channels[0] = { title: 'AHEAD-F PLAIN', category_id: 31 };
        channels[1] = { title: 'AHEAD-F OTHER', category_id: 31 };
        expect([...mostlySunkLiveCategoryIds(channels)]).toEqual([31]);
    });
});

describe("Direct's mostly sunk categories (C155 b2)", () => {
    const channel = (title: string, category_id: number) => ({
        title,
        category_id,
    });
    const run = (name: string, from: number, to: number, category: number) =>
        Array.from({ length: to - from + 1 }, (_, i) =>
            channel(`${name} ${from + i}`, category)
        );

    it('takes a category from 80 % of its channels going down in « Tout », not below', () => {
        const ids = mostlySunkLiveCategoryIds([
            // 10 of 12 multiplied: 83 %.
            ...run('|EU| FR SOCCER PPV', 1, 10, 1),
            channel('FR - TF1', 1),
            channel('FR - M6', 1),
            // 4 of 6 in 4K: 67 %.
            channel('FR - TF1 4K', 2),
            channel('FR - M6 4K', 2),
            channel('FR - ARTE UHD', 2),
            channel('FR - W9 4K', 2),
            channel('FR - TMC', 2),
            channel('FR - NRJ 12', 2),
            // 8 of 10 in 4K: 80 %, just enough.
            ...Array.from({ length: 8 }, (_, i) =>
                channel(`NATURE ${String.fromCharCode(65 + i)} 4K`, 3)
            ),
            channel('NATURE PLAIN', 3),
            channel('NATURE OTHER', 3),
            // The everyday channels.
            channel('FR - FRANCE 2', 4),
            channel('FR - FRANCE 3', 4),
        ]);
        expect([...ids].sort()).toEqual([1, 3]);
    });

    it('counts a run over all the channels, as « Tout » does', () => {
        // 6 numbers here and 6 there: each side alone is no run of 10.
        const ids = mostlySunkLiveCategoryIds([
            ...run('DAZN PRIME', 1, 6, 7),
            ...run('DAZN PRIME', 7, 12, 8),
            channel('BBC ONE', 9),
        ]);
        expect([...ids].sort()).toEqual([7, 8]);
        expect(mostlySunkLiveCategoryIds(run('DAZN PRIME', 1, 6, 7)).size).toBe(
            0
        );
    });

    it('works a list out once, and gives nothing for no channel', () => {
        const channels = [...run('ESPN PLAY', 1, 12, 5)];
        const first = mostlySunkLiveCategoryIds(channels);
        expect(mostlySunkLiveCategoryIds(channels)).toBe(first);
        expect(mostlySunkLiveCategoryIds([]).size).toBe(0);
    });

    it("leaves « Tout »'s order as it was", () => {
        const channels = [
            channel('FR - TF1 4K', 1),
            channel('FR - TF1', 2),
            ...run('ESPN PLAY', 1, 10, 3),
            channel('FR - M6', 2),
        ];
        expect(
            sinkStreamingPlatformChannels(channels, []).map((c) => c.title)
        ).toEqual([
            'FR - TF1',
            'FR - M6',
            'FR - TF1 4K',
            ...run('ESPN PLAY', 1, 10, 3).map((c) => c.title),
        ]);
    });
});
