import { TestBed } from '@angular/core/testing';
import {
    ActivatedRouteSnapshot,
    convertToParamMap,
    Route,
    RouterStateSnapshot,
} from '@angular/router';
import { XtreamKeptSheets } from '@iptvnator/portal/xtream/data-access';
import { SheetPrefetchWait } from '@iptvnator/ui/components';
import { createXtreamRoutes } from '../xtream-feature.routes';

/** When the main button went down on the card (`performance.now()`). */
const PRESSED_AT = 4_321;
import {
    serialOpeningWaitResolver,
    XTREAM_SERIES_OPENING_WAIT_MS,
} from './serial-opening-wait.resolver';

/** The route of series 103 of account pl-1, under the account's `:id`. */
function seriesRoute(): ActivatedRouteSnapshot {
    const step = (params: Record<string, string>) =>
        ({ paramMap: convertToParamMap(params) }) as ActivatedRouteSnapshot;
    const self = {
        paramMap: convertToParamMap({ categoryId: '7', serialId: '103' }),
    } as ActivatedRouteSnapshot;
    Object.defineProperty(self, 'pathFromRoot', {
        value: [step({}), step({ id: 'pl-1' }), step({}), self],
    });
    return self;
}

// H26 4-9, C156 b (Hugo, 27 Nov 2026 at 12:45: « Le choix 156 B »): a click
// on a series asked ahead keeps the grid until it can come whole, 150 ms at
// most.
describe('serialOpeningWaitResolver (C156 b)', () => {
    let askedAheadWait: jest.Mock;
    const resolve = () =>
        TestBed.runInInjectionContext(() =>
            serialOpeningWaitResolver(seriesRoute(), {} as RouterStateSnapshot)
        );
    /** When the resolver's answer comes, in ms after the click (or null). */
    async function settledAt(result: unknown, until: number) {
        let at: number | null = null;
        const started = Date.now();
        void Promise.resolve(result).then(() => (at = Date.now() - started));
        for (let t = 0; t <= until && at === null; t += 10) {
            await jest.advanceTimersByTimeAsync(10);
        }
        return at;
    }

    beforeEach(() => {
        jest.useFakeTimers();
        askedAheadWait = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamKeptSheets, useValue: { askedAheadWait } },
                {
                    provide: SheetPrefetchWait,
                    useValue: { lastPress: () => PRESSED_AT },
                },
            ],
        });
    });
    afterEach(() => jest.useRealTimers());

    it('nothing on its way, or asked only by the press: the sheet opens at once, as before', () => {
        askedAheadWait.mockReturnValue(undefined);
        expect(resolve()).toBe(true);
        expect(askedAheadWait).toHaveBeenCalledWith(
            'series',
            'pl-1',
            '103',
            PRESSED_AT,
            XTREAM_SERIES_OPENING_WAIT_MS
        );
    });

    it('the answer on its way comes in 100 ms: the grid stays until then, and not longer', async () => {
        askedAheadWait.mockReturnValue(
            new Promise<void>((done) => setTimeout(done, 100))
        );
        const at = await settledAt(resolve(), 400);
        expect(at).toBeGreaterThanOrEqual(100);
        expect(at).toBeLessThan(XTREAM_SERIES_OPENING_WAIT_MS);
    });

    it('a slower answer: the sheet opens 150 ms after the click, its head first as before', async () => {
        askedAheadWait.mockReturnValue(
            new Promise<void>((done) => setTimeout(done, 1_200))
        );
        const at = await settledAt(resolve(), 400);
        expect(at).toBe(XTREAM_SERIES_OPENING_WAIT_MS);
    });

    it('a failed answer: the sheet opens at once', async () => {
        askedAheadWait.mockReturnValue(Promise.reject(new Error('provider')));
        expect(await settledAt(resolve(), 400)).toBe(0);
    });

    it('is on the route of a series sheet, and only there', () => {
        const all: Route[] = [];
        const walk = (routes: Route[]) =>
            routes.forEach((route) => {
                all.push(route);
                walk(route.children ?? []);
            });
        walk(createXtreamRoutes());
        const waiting = all.filter(
            (route) =>
                route.resolve?.['openingWait'] === serialOpeningWaitResolver
        );
        expect(waiting.map((route) => route.path)).toEqual([
            ':categoryId/:serialId',
        ]);
    });
});
