import { accountTitlesToldApart } from '@iptvnator/shared/interfaces';
import { MERGE_DUPLICATES_STORAGE_PREFIX } from '../merge-duplicates-saved.util';
import { mergeWhenOn } from '../stores/features/with-selection-content.util';
import type { XtreamSelectionItem } from '../stores/features/with-selection.models';
import { channelNamesRead } from '../streaming-platforms.util';
import { ASKED_MS, CatalogReadAhead } from './catalog-read-ahead';
import { workOutRowsAhead } from './catalog-rows-ahead';

describe('the lists read ahead of a first visit', () => {
    let revision: number | null;
    let ahead: CatalogReadAhead;

    beforeEach(() => {
        revision = 7;
        ahead = new CatalogReadAhead(async () => revision);
    });

    const start = (key: string, read: () => Promise<unknown[]>) =>
        ahead.start([{ key, read }]);

    it('gives the list once, then lets it go', async () => {
        await start('a:movie', async () => ['film']);
        expect(await ahead.take('a:movie')).toEqual(['film']);
        expect(await ahead.take('a:movie')).toBeUndefined();
    });

    it('gives nothing for another account or type', async () => {
        await start('a:movie', async () => ['film']);
        expect(await ahead.take('b:movie')).toBeUndefined();
        expect(await ahead.take('a:series')).toBeUndefined();
    });

    it('reads no more what a visit took, until its account is left', async () => {
        const read = jest.fn(async () => ['film']);
        await ahead.take('a:movie');
        await start('a:movie', read);
        ahead.forget('b');
        await start('a:movie', read);
        expect(read).not.toHaveBeenCalled();
        ahead.forget('a');
        await start('a:movie', read);
        expect(read).toHaveBeenCalledTimes(1);
        expect(await ahead.take('a:movie')).toEqual(['film']);
    });

    it('reads again only a list the catalog changed', async () => {
        const read = jest.fn(async () => [`film ${revision}`]);
        await start('a:movie', read);
        await start('a:movie', read);
        expect(read).toHaveBeenCalledTimes(1);
        revision = 8;
        await start('a:movie', read);
        expect(read).toHaveBeenCalledTimes(2);
        expect(await ahead.take('a:movie')).toEqual(['film 8']);
    });

    it('reads again a list whose read failed', async () => {
        const read = jest
            .fn<Promise<unknown[]>, []>()
            .mockRejectedValueOnce(new Error('the database is busy'))
            .mockResolvedValue(['film']);
        await start('a:movie', read);
        await start('a:movie', read);
        expect(await ahead.take('a:movie')).toEqual(['film']);
    });

    it('gives a click in the middle the lists still to come', async () => {
        let answer: (rows: string[]) => void = () => undefined;
        const films = jest.fn(async () => ['film']);
        const started = ahead.start([
            {
                key: 'a:categories',
                read: () =>
                    new Promise<string[]>((resolve) => (answer = resolve)),
            },
            { key: 'a:movie', read: films },
        ]);
        const taken = Promise.all([
            ahead.take('a:categories'),
            ahead.take('a:movie'),
        ]);
        for (let turn = 0; turn < 6; turn++) await Promise.resolve();
        expect(films).not.toHaveBeenCalled();
        answer(['category']);
        await started;
        expect(await taken).toEqual([['category'], ['film']]);
        expect(films).toHaveBeenCalledTimes(1);
    });

    it('drops the list when the catalog changed since', async () => {
        await start('a:movie', async () => ['old film']);
        revision = 8;
        expect(await ahead.take('a:movie')).toBeUndefined();
    });

    it('drops the list while an import runs', async () => {
        await start('a:movie', async () => ['old film']);
        revision = null;
        expect(await ahead.take('a:movie')).toBeUndefined();
    });

    it('reads nothing ahead while an import runs', async () => {
        revision = null;
        const read = jest.fn(async () => ['half a catalog']);
        await start('a:movie', read);
        expect(read).not.toHaveBeenCalled();
        revision = 7;
        expect(await ahead.take('a:movie')).toBeUndefined();
    });

    it('sees a change that lands while the click waits for the rows', async () => {
        let answer: (rows: string[]) => void = () => undefined;
        const started = start(
            'a:movie',
            () => new Promise<string[]>((resolve) => (answer = resolve))
        );
        for (let turn = 0; turn < 6; turn++) await Promise.resolve();
        const taken = ahead.take('a:movie');
        revision = 8;
        answer(['old film']);
        await started;
        expect(await taken).toBeUndefined();
    });

    // 5-FILMS-1ER-CLIC-DESSIN-VIDE-F3: the click waited for this answer.
    describe('asked as the pointer reaches its tab', () => {
        let asks: number;

        beforeEach(async () => {
            asks = 0;
            ahead = new CatalogReadAhead(async () => {
                asks++;
                return revision;
            });
            await start('a:movie', async () => ['film']);
            await ahead.ask();
            asks = 0;
        });
        afterEach(() => jest.restoreAllMocks());

        it('gives the list without asking, and says after whether it is still true', async () => {
            expect(await ahead.take('a:movie')).toEqual(['film']);
            expect(asks).toBe(0);
            expect(await ahead.stillTrue()).toBe(true);
            expect(asks).toBe(1);
            // Said once: nothing else was given on that answer.
            expect(await ahead.stillTrue()).toBe(true);
            expect(asks).toBe(1);
        });

        it('hears of a change come since', async () => {
            revision = 8;
            expect(await ahead.take('a:movie')).toEqual(['film']);
            expect(await ahead.stillTrue()).toBe(false);
            // That answer is never used again.
            await start('b:movie', async () => ['other film']);
            expect(await ahead.take('b:movie')).toEqual(['other film']);
        });

        it('asks again once late, or when a change was under way', async () => {
            const late = Date.now() + ASKED_MS + 1;
            const clock = jest.spyOn(Date, 'now').mockReturnValue(late);
            expect(await ahead.take('a:movie')).toEqual(['film']);
            expect(asks).toBe(1);
            clock.mockRestore();

            await start('b:movie', async () => ['other film']);
            revision = null;
            await ahead.ask();
            revision = 7;
            asks = 0;
            expect(await ahead.take('b:movie')).toEqual(['other film']);
            expect(asks).toBe(1);
        });
    });

    it('hands its rows over once read, never those it did not read', async () => {
        const ready = jest.fn();
        const rows = ['film'];
        const begin = (key: string, read: () => Promise<unknown[]>) =>
            ahead.start([{ key, read, ready }]);
        await begin('a:movie', async () => rows);
        expect(ready).toHaveBeenCalledTimes(1);
        expect(ready.mock.calls[0][0]).toBe(rows);

        // 5-AVANCE-REFAITE-A-CHAQUE-PAGE-F1: every page opened asks again;
        // the same rows, still true, had all their names read again.
        await begin('a:movie', async () => ['never read']);
        expect(ready).toHaveBeenCalledTimes(1);
        revision = 8;
        const changed = ['new film'];
        await begin('a:movie', async () => changed);
        expect(ready).toHaveBeenCalledTimes(2);
        expect(ready.mock.calls[1][0]).toBe(changed);
        expect(await ahead.take('a:movie')).toBe(changed);

        await begin('b:movie', async () => {
            throw new Error('the database is busy');
        });
        revision = null;
        await begin('c:movie', async () => ['half a catalog']);
        expect(ready).toHaveBeenCalledTimes(2);
    });

    it('leaves a failed read to the usual one', async () => {
        await start('a:movie', async () => {
            throw new Error('the database is busy');
        });
        expect(await ahead.take('a:movie')).toBeUndefined();
    });
});

type Idle = (deadline: { timeRemaining(): number }) => void;

describe('what the first image of Films works out, done while the home rests', () => {
    const browser = globalThis as { requestIdleCallback?: unknown };
    const own = browser.requestIdleCallback;
    let waiting: Idle[];
    let reads: number;

    /** `count` films, each name read counted: two copies of each, one abroad. */
    const films = (count: number): XtreamSelectionItem[] =>
        Array.from({ length: count }, (_, at) => {
            const name = `FR - Film ${at >> 1} (2021)`;
            const title = at % 2 ? `${name} FHD` : `${name} 4K`;
            return {
                get title() {
                    reads++;
                    return at === 1 ? 'FR - Film 0 (US) (2021)' : title;
                },
            } as XtreamSelectionItem;
        });
    /** One idle moment, long enough for `looks` looks at the time left. */
    const rest = (looks = Number.POSITIVE_INFINITY) => {
        const run = waiting.shift();
        run?.({ timeRemaining: () => (looks-- > 0 ? 40 : 0) });
    };
    /** What the page asks of its titles at the click. */
    const open = (rows: XtreamSelectionItem[], merge = true) => {
        reads = 0;
        const shown = mergeWhenOn('vod', { vod: merge, series: false }, rows);
        return { shown, apart: accountTitlesToldApart(rows), reads };
    };

    beforeEach(() => {
        reads = 0;
        waiting = [];
        browser.requestIdleCallback = (run: Idle) => waiting.push(run);
        localStorage.setItem(MERGE_DUPLICATES_STORAGE_PREFIX + 'vod', '1');
    });
    afterEach(() => {
        browser.requestIdleCallback = own;
        localStorage.clear();
    });

    it('leaves the click no title to read, and the same page', () => {
        const rows = films(300);
        workOutRowsAhead('movie', rows);
        expect(reads).toBe(0);
        rest();
        expect(waiting).toHaveLength(0);

        const ready = open(rows);
        expect(ready.reads).toBe(0);
        const asBefore = open(films(300));
        expect(asBefore.reads).toBeGreaterThan(0);
        expect(ready.shown).toHaveLength(asBefore.shown.length);
        expect(ready.apart).toEqual(asBefore.apart);

        // Direct's channels: their names, that « Tout » sorts by.
        const known = channelNamesRead();
        workOutRowsAhead('live', [{ title: 'FR - Ahead 2', category_id: 1 }]);
        while (waiting.length > 0) rest();
        expect(channelNamesRead()).toBe(known + 1);
    });

    it('gives the page back between two slices, and goes on at the next rest', () => {
        const rows = films(300);
        workOutRowsAhead('movie', rows);
        rest(1);
        expect(reads).toBeGreaterThan(0);
        expect(reads).toBeLessThan(300);
        let rests = 1;
        while (waiting.length > 0 && rests < 50) {
            const before = reads;
            rest(1);
            expect(reads - before).toBeLessThan(300);
            rests++;
        }
        expect(rests).toBeGreaterThan(5);
        expect(open(rows).reads).toBe(0);
    });

    it('a click in the middle gets the whole page', () => {
        const rows = films(300);
        workOutRowsAhead('movie', rows);
        rest(2);
        const { shown, apart } = open(rows);
        const asBefore = open(films(300));
        expect(shown).toHaveLength(asBefore.shown.length);
        expect(apart).toEqual(asBefore.apart);
        while (waiting.length > 0) rest();
        expect(open(rows).apart).toBe(apart);
    });

    it('reads no duplicate key for a screen that keeps them all', () => {
        localStorage.clear();
        const rows = films(300);
        workOutRowsAhead('movie', rows);
        rest();
        expect(open(rows, false).reads).toBe(0);
        expect(open(rows, true).reads).toBeGreaterThan(0);
    });

    // The mobile app, 4.76.
    it('leaves the last list for later on a phone hot or short of battery', () => {
        const phone = globalThis as { AuroraPhone?: unknown };
        const say = (calm: boolean) => {
            phone.AuroraPhone = { tell: jest.fn(), calm };
            window.dispatchEvent(
                new CustomEvent('aurora:app', { detail: { order: 'calm' } })
            );
        };
        const first = films(300);
        const last = films(300);
        try {
            say(true);
            workOutRowsAhead('movie', first);
            workOutRowsAhead('movie', last);
            expect(waiting).toHaveLength(0);
            // Direct shows what its channels' names say: read all the same.
            workOutRowsAhead('live', [
                { title: 'FR - Calm 1', category_id: 1 },
            ]);
            expect(waiting).toHaveLength(1);
            while (waiting.length > 0) rest();

            say(false);
            expect(waiting).toHaveLength(1);
            rest();
        } finally {
            delete phone.AuroraPhone;
        }
        expect(open(last).reads).toBe(0);
        expect(open(first).reads).toBeGreaterThan(0);
    });

    it('asks for no rest without a title', () => {
        workOutRowsAhead('series', []);
        expect(waiting).toHaveLength(0);
    });
});
