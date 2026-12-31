import { TestBed } from '@angular/core/testing';
import { TmdbEnrichmentService } from '@iptvnator/services';
import type { KeptXtreamDetailAnswer } from '@iptvnator/shared/interfaces';
import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import {
    requestXtreamDetails,
    xtreamDetailsAnswerKey,
} from './xtream-details-request-guard';
import {
    XTREAM_SHEET_AHEAD_FRESH_MS,
    XTREAM_SHEET_AHEAD_SLOW_FAILURE_MS,
    XtreamKeptSheets,
} from './xtream-kept-sheets';
import { SHEETS_AHEAD_HABITS_KEY } from './xtream-sheets-ahead-habits';

// C145 d1 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): after a restart, a sheet opened before is drawn whole at once —
// the 3 heads seen in the e2e (the list's, the provider's, TMDB's) were the
// sheets kept on disk never read back, the store's initialize() being no
// path of the app. Read back once a session; a sheet opened meanwhile waits.

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

const row = (itemId: string, answer: object): KeptXtreamDetailAnswer => ({
    kind: 'series',
    itemId,
    answer: JSON.stringify(answer),
    merge: null,
});

function setUp(disk: {
    getKeptDetailAnswers?: jest.Mock;
    keepDetailAnswer?: jest.Mock;
}): XtreamKeptSheets {
    TestBed.configureTestingModule({
        providers: [
            { provide: XTREAM_DATA_SOURCE, useValue: disk },
            {
                provide: TmdbEnrichmentService,
                useValue: { isEnabled: () => false },
            },
        ],
    });
    return TestBed.inject(XtreamKeptSheets);
}

function sheetRequest() {
    const drawn: unknown[] = [];
    const steps: string[] = [];
    const provider = deferred<object>();
    const options = {
        key: xtreamDetailsAnswerKey('series', 'p', '7'),
        isCurrent: () => true,
        request: jest.fn(() => provider.promise),
        drawNow: (value: unknown) => {
            steps.push('draw');
            drawn.push(value);
        },
        setLoading: (loading: boolean) => steps.push(`loading:${loading}`),
        clear: () => steps.push('clear'),
        fail: jest.fn(),
        warn: jest.fn(),
    };
    return { drawn, steps, provider, options };
}

afterEach(() => {
    TestBed.resetTestingModule();
    localStorage.clear();
});

describe('XtreamKeptSheets (C145 d1, after a restart)', () => {
    it('draws a sheet opened while the kept sheets are read back whole, once they are here', async () => {
        const rows = deferred<KeptXtreamDetailAnswer[]>();
        const kept = setUp({
            getKeptDetailAnswers: jest.fn(() => rows.promise),
            keepDetailAnswer: jest.fn(),
        });
        const shown = { info: { name: 'Black Harbor' }, episodes: {} };
        const sheet = sheetRequest();

        const settled = requestXtreamDetails(kept.answers, sheet.options);
        expect(sheet.steps).toEqual(['loading:true', 'clear']);
        expect(sheet.options.request).not.toHaveBeenCalled();

        rows.resolve([row('7', shown)]);
        await new Promise((done) => setTimeout(done, 0));

        expect(sheet.drawn).toEqual([shown]);
        expect(sheet.steps).toEqual([
            'loading:true',
            'clear',
            'draw',
            'loading:false',
        ]);
        expect(sheet.options.request).toHaveBeenCalledTimes(1);
        sheet.provider.resolve(shown);
        await settled;
        expect(sheet.drawn).toEqual([shown]);
    });

    it('reads a playlist back once a session, and never waits again after it', async () => {
        const getKeptDetailAnswers = jest.fn().mockResolvedValue([]);
        const kept = setUp({
            getKeptDetailAnswers,
            keepDetailAnswer: jest.fn(),
        });
        const key = xtreamDetailsAnswerKey('vod', 'p', '1');

        expect(kept.answers.ready?.(key)).toBeInstanceOf(Promise);
        await kept.restore('p');
        await kept.restore('p');

        expect(getKeptDetailAnswers).toHaveBeenCalledTimes(1);
        expect(getKeptDetailAnswers).toHaveBeenCalledWith('p');
        expect(kept.answers.ready?.(key)).toBeUndefined();
        expect(
            kept.answers.ready?.(xtreamDetailsAnswerKey('vod', 'q', '1'))
        ).toBeInstanceOf(Promise);
    });

    it('brings the film sheet code with kept films, so one is drawn in the same task', async () => {
        const kept = setUp({
            getKeptDetailAnswers: jest.fn().mockResolvedValue([
                {
                    kind: 'vod',
                    itemId: '5',
                    answer: '{"info":{}}',
                    merge: null,
                },
            ]),
            keepDetailAnswer: jest.fn(),
        });
        expect(kept.vodHelpers()).toBeUndefined();

        await kept.restore('p');

        expect(
            kept.vodHelpers()?.applyNewerXtreamVodPlaybackSource
        ).toBeInstanceOf(Function);
        expect(kept.answers.peek(xtreamDetailsAnswerKey('vod', 'p', '5'))).toBe(
            '{"info":{}}'
        );
    });

    it('never waits without a disk, and a failed read waits no more', async () => {
        const key = xtreamDetailsAnswerKey('series', 'p', '7');
        expect(setUp({}).answers.ready?.(key)).toBeUndefined();
        TestBed.resetTestingModule();
        // The page hears of each answer, and keeps none (4.25).
        const page = setUp({ keepDetailAnswer: jest.fn() });
        expect(page.answers.ready?.(key)).toBeUndefined();
        TestBed.resetTestingModule();

        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const kept = setUp({
            getKeptDetailAnswers: jest.fn().mockRejectedValue(new Error('db')),
            keepDetailAnswer: jest.fn(),
        });
        await expect(kept.restore('p')).resolves.toBeUndefined();
        expect(kept.answers.ready?.(key)).toBeUndefined();
        warn.mockRestore();
    });

    it('lets a sheet the user left behind meanwhile ask nothing', async () => {
        const rows = deferred<KeptXtreamDetailAnswer[]>();
        const kept = setUp({
            getKeptDetailAnswers: jest.fn(() => rows.promise),
            keepDetailAnswer: jest.fn(),
        });
        let current = true;
        const sheet = sheetRequest();
        const settled = requestXtreamDetails(kept.answers, {
            ...sheet.options,
            isCurrent: () => current,
        });

        current = false;
        rows.resolve([]);
        await settled;

        expect(sheet.options.request).not.toHaveBeenCalled();
        expect(sheet.drawn).toEqual([]);
    });
});

// 5-FILMS-COPIER-LIEN-DEJA-SU-F4: « Copier le lien » of a hovered card asked
// the provider again for the answer its hover had just brought.
describe('XtreamKeptSheets.answerJustAhead', () => {
    const key = xtreamDetailsAnswerKey('vod', 'p', '42');
    const film = '{"movie_data":{"stream_id":42}}';
    const read = (kept: XtreamKeptSheets) =>
        kept.answerJustAhead('vod', 'p', 42);

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('waits for the answer on its way, not for TMDB, and leaves it fresh for its opening; none past a minute', async () => {
        const kept = setUp({});
        await expect(read(kept)).resolves.toBeUndefined();

        const answered = deferred<void>();
        kept.askingAhead(
            key,
            answered.promise,
            new Promise<void>(() => undefined)
        );
        const known = read(kept);
        kept.keepAnswerAhead(key, film);
        answered.resolve();
        await expect(known).resolves.toBe(film);

        jest.advanceTimersByTime(XTREAM_SHEET_AHEAD_FRESH_MS - 1);
        await expect(read(kept)).resolves.toBe(film);
        expect(kept.answers.fresh?.(key)).toBe(true);

        kept.keepAnswerAhead(key, film);
        jest.advanceTimersByTime(XTREAM_SHEET_AHEAD_FRESH_MS);
        await expect(read(kept)).resolves.toBeUndefined();
    });

    it.each([
        ['quickly: asked again', 100, false],
        ['out of time: said', XTREAM_SHEET_AHEAD_SLOW_FAILURE_MS, true],
    ])('a sheet asked ahead that failed %s', async (_how, failMs, said) => {
        const kept = setUp({});
        const silent = new Error('timeout of 30000ms exceeded');
        const answered = new Promise<void>((_done, fail) =>
            setTimeout(() => fail(silent), failMs)
        );
        kept.askingAhead(key, answered, answered);
        const told = read(kept).then(
            (answer) => ({ answer, error: null }),
            (error: unknown) => ({ answer: null, error })
        );
        await jest.advanceTimersByTimeAsync(failMs);
        await expect(told).resolves.toEqual(
            said
                ? { answer: null, error: silent }
                : { answer: undefined, error: null }
        );
    });
});

// H26 4-9, C156 b (Hugo, 27 Nov 2026 at 12:45: « Le choix 156 B »): the route
// of a series' sheet waits, 150 ms at most, for a sheet asked ahead before the
// button went down only.
describe('XtreamKeptSheets.askedAheadWait (C156 b)', () => {
    const later = () => performance.now() + 1;
    /** The most the route waits (`XTREAM_SERIES_OPENING_WAIT_MS`). */
    const WITHIN_MS = 150;

    it('nothing to wait for until a sheet is asked ahead; asked before the press: waits for its answer then its merge, and no more once both are here', async () => {
        const kept = setUp({});
        expect(
            kept.askedAheadWait('series', 'p', '7', later(), WITHIN_MS)
        ).toBeUndefined();
        const key = xtreamDetailsAnswerKey('series', 'p', '7');
        const answered = deferred<void>();
        const whole = deferred<void>();
        kept.askingAhead(key, answered.promise, whole.promise);

        let done = false;
        void kept
            .askedAheadWait('series', 'p', '7', later(), WITHIN_MS)
            ?.then(() => (done = true));
        answered.resolve();
        await new Promise((tick) => setTimeout(tick, 0));
        expect(done).toBe(false);
        whole.resolve();
        await new Promise((tick) => setTimeout(tick, 0));
        expect(done).toBe(true);
        expect(
            kept.askedAheadWait('series', 'p', '7', later(), WITHIN_MS)
        ).toBeUndefined();
    });

    it('a sheet asked only by the press (or after it): opens as before', () => {
        const kept = setUp({});
        const pressedAt = performance.now() - 1;
        const pending = new Promise<void>(() => undefined);
        kept.askingAhead(
            xtreamDetailsAnswerKey('series', 'p', '7'),
            pending,
            pending
        );
        expect(
            kept.askedAheadWait('series', 'p', '7', pressedAt, WITHIN_MS)
        ).toBeUndefined();
        expect(
            kept.askedAheadWait('series', 'p', '7', -Infinity, WITHIN_MS)
        ).toBeUndefined();
    });

    it('another sheet asked ahead does not make this one wait', () => {
        const kept = setUp({});
        const pending = new Promise<void>(() => undefined);
        kept.askingAhead(
            xtreamDetailsAnswerKey('series', 'p', '8'),
            pending,
            pending
        );
        expect(
            kept.askedAheadWait('series', 'p', '7', later(), WITHIN_MS)
        ).toBeUndefined();
    });

    // 5-SERIE-SURVOLEE-FICHE-ENTIERE-TARD-F3: the user's provider tells a series
    // in 576 to 663 ms (25 Dec 2026). Clicked 400 ms after the pointer came,
    // each one kept the grid 150 ms, then opened with its head first anyway.
    describe('once the account has told how long its sheets take', () => {
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        const after = (ms: number, then: () => void = () => undefined) =>
            new Promise<void>((done) =>
                setTimeout(() => {
                    then();
                    done();
                }, ms)
            );
        /** A sheet asked ahead: answered, then whole, after so many ms. */
        const ask = (
            kept: XtreamKeptSheets,
            id: string,
            answeredMs: number,
            wholeMs = answeredMs,
            playlistId = 'p'
        ) => {
            const key = xtreamDetailsAnswerKey('series', playlistId, id);
            const answered = after(answeredMs, () =>
                kept.keepAnswerAhead(key, '{}')
            );
            kept.askingAhead(key, answered, after(wholeMs));
        };
        /** Sheets asked one after the other, whole after so many ms each. */
        const known = async (
            kept: XtreamKeptSheets,
            times: readonly number[],
            playlistId = 'p'
        ) => {
            for (const [index, ms] of times.entries()) {
                ask(kept, `known-${index}`, ms, ms, playlistId);
                await jest.advanceTimersByTimeAsync(ms);
            }
        };
        /** Clicked `ms` later: does the grid stay for it? */
        const waitsAfter = async (
            kept: XtreamKeptSheets,
            ms: number,
            playlistId = 'p'
        ) => {
            await jest.advanceTimersByTimeAsync(ms);
            return !!kept.askedAheadWait(
                'series',
                playlistId,
                '7',
                later(),
                WITHIN_MS
            );
        };

        it('a sheet none of the last ones would be in time for: opens at once; one that may just be: waits', async () => {
            const kept = setUp({});
            await known(kept, [620, 600, 640]);
            ask(kept, '7', 620);
            // 449 + 150: a millisecond before the quickest of the three.
            expect(await waitsAfter(kept, 449)).toBe(false);
            expect(await waitsAfter(kept, 1)).toBe(true);
        });

        it.each([
            ['two sheets known only', [620, 600], true],
            ['one of the last came that soon', [620, 240, 640], true],
            [
                'the one that came that soon is twenty sheets old',
                [240, ...Array<number>(20).fill(620)],
                false,
            ],
        ])('%s', async (_what, times, waits) => {
            const kept = setUp({});
            await known(kept, times);
            ask(kept, '7', 620);
            expect(await waitsAfter(kept, 100)).toBe(waits);
        });

        it('answered, its merge alone on its way: waits; such a merge, a failure and another account tell nothing of this one', async () => {
            const kept = setUp({});
            await known(kept, [620, 600, 640]);
            // Its answer kept already: its merge alone, whole after 30 ms.
            ask(kept, 'known-0', 10, 30);
            await jest.advanceTimersByTimeAsync(30);
            const failed = after(20).then(() => {
                throw new Error('provider');
            });
            kept.askingAhead(
                xtreamDetailsAnswerKey('series', 'p', '8'),
                failed,
                failed
            );
            await jest.advanceTimersByTimeAsync(20);
            await known(kept, [40, 40, 40], 'q');

            ask(kept, '7', 300, 900);
            expect(await waitsAfter(kept, 100)).toBe(false);
            expect(await waitsAfter(kept, 200)).toBe(true);
            ask(kept, '7', 620, 620, 'q');
            expect(await waitsAfter(kept, 100, 'q')).toBe(true);
        });

        it('the last launch told it: the first sheet hovered after a restart opens at once', async () => {
            await known(setUp({}), [620, 600, 640]);
            TestBed.resetTestingModule();
            const next = setUp({});
            ask(next, '7', 620);
            expect(await waitsAfter(next, 100)).toBe(false);
        });

        it.each(['[["series:p"', '{}', '[["series:p",5]]'])(
            'kept unreadable (%s): learnt again',
            async (unreadable) => {
                localStorage.setItem(SHEETS_AHEAD_HABITS_KEY, unreadable);
                const kept = setUp({});
                await known(kept, [620, 600, 640]);
                ask(kept, '7', 620);
                expect(await waitsAfter(kept, 100)).toBe(false);
            }
        );
    });
});
