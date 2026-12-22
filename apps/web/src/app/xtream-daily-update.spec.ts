import { EnvironmentInjector, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { fileURLToPath } from 'node:url';

const run = jest.fn();
jest.unstable_mockModule(
    fileURLToPath(new URL('./xtream-daily-update-runtime.ts', import.meta.url)),
    () => ({ runXtreamDailyUpdate: run })
);
const { provideXtreamDailyUpdate } = await import('./xtream-daily-update');

type Bridge = Record<string, unknown> | undefined;
const host = window as unknown as { electron?: Bridge };
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('provideXtreamDailyUpdate (R5, C207 b)', () => {
    const original = host.electron;

    function start(electron: Bridge): void {
        host.electron = electron;
        TestBed.configureTestingModule({
            providers: [provideXtreamDailyUpdate()],
        });
        TestBed.inject(EnvironmentInjector);
    }

    afterEach(() => {
        host.electron = original;
        run.mockReset();
        TestBed.resetTestingModule();
    });

    it("runs the day's update after the preload's delay, in the app's injection context, calling nothing to know it", async () => {
        let injected = false;
        run.mockImplementation(() => {
            injected = inject(EnvironmentInjector) !== null;
        });
        const update = jest.fn();
        start({ xtreamUpdateCatalog: update, xtreamDailyUpdateStartMs: 0 });
        // The app does not wait for it.
        expect(run).not.toHaveBeenCalled();
        await pause();
        await pause();
        expect(run).toHaveBeenCalledTimes(1);
        expect(injected).toBe(true);
        // The launch ratchet counts bridge calls before the first card: the
        // delay is read, never asked (the update itself calls later).
        expect(update).not.toHaveBeenCalled();
    });

    it('stays off in the e2e runs, with an older preload, and in the browser', async () => {
        start({ xtreamUpdateCatalog: jest.fn(), xtreamDailyUpdateStartMs: -1 });
        await pause();
        TestBed.resetTestingModule();
        // An older preload's method is not called: no IPC at the launch.
        const olderMethod = jest.fn().mockResolvedValue(0);
        start({
            xtreamUpdateCatalog: jest.fn(),
            xtreamDailyUpdateStartMs: olderMethod,
        });
        await pause();
        TestBed.resetTestingModule();
        start({
            xtreamUpdateCatalog: jest.fn(),
            xtreamDailyUpdateStartMs: NaN,
        });
        await pause();
        TestBed.resetTestingModule();
        start({ xtreamUpdateCatalog: jest.fn() });
        TestBed.resetTestingModule();
        start({ xtreamDailyUpdateStartMs: 0 });
        TestBed.resetTestingModule();
        start(undefined);
        await pause();
        await pause();
        expect(olderMethod).not.toHaveBeenCalled();
        expect(run).not.toHaveBeenCalled();
    });
});
