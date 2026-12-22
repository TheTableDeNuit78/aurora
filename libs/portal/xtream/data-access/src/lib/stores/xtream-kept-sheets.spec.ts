import { TestBed } from '@angular/core/testing';
import { TmdbEnrichmentService } from '@iptvnator/services';
import type { KeptXtreamDetailAnswer } from '@iptvnator/shared/interfaces';
import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import {
    requestXtreamDetails,
    xtreamDetailsAnswerKey,
} from './xtream-details-request-guard';
import { XtreamKeptSheets } from './xtream-kept-sheets';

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

afterEach(() => TestBed.resetTestingModule());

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

// H26 4-9, C156 b (Hugo, 27 Nov 2026 at 12:45: « Le choix 156 B »): the route
// of a series' sheet waits, 150 ms at most, for a sheet asked ahead before the
// button went down only.
describe('XtreamKeptSheets.askedAheadWait (C156 b)', () => {
    const later = () => performance.now() + 1;

    it('a sheet not asked ahead: nothing to wait for', () => {
        const kept = setUp({});
        expect(
            kept.askedAheadWait('series', 'p', '7', later())
        ).toBeUndefined();
    });

    it('a sheet asked before the press: waits for its answer then its merge, and no more once both are here', async () => {
        const kept = setUp({});
        const key = xtreamDetailsAnswerKey('series', 'p', '7');
        const answered = deferred<void>();
        const whole = deferred<void>();
        kept.askingAhead(key, answered.promise, whole.promise);

        let done = false;
        void kept
            .askedAheadWait('series', 'p', '7', later())
            ?.then(() => (done = true));
        answered.resolve();
        await new Promise((tick) => setTimeout(tick, 0));
        expect(done).toBe(false);
        whole.resolve();
        await new Promise((tick) => setTimeout(tick, 0));
        expect(done).toBe(true);
        expect(
            kept.askedAheadWait('series', 'p', '7', later())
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
            kept.askedAheadWait('series', 'p', '7', pressedAt)
        ).toBeUndefined();
        expect(
            kept.askedAheadWait('series', 'p', '7', -Infinity)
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
            kept.askedAheadWait('series', 'p', '7', later())
        ).toBeUndefined();
    });
});
