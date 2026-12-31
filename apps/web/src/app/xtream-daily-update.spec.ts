import { EnvironmentInjector, InjectionToken } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const startUpdate = jest.fn();
const waitQuiet = jest.fn<Promise<void>, [unknown]>();
jest.unstable_mockModule(
    fileURLToPath(new URL('./xtream-daily-update-runtime.ts', import.meta.url)),
    () => ({ startXtreamDailyUpdate: startUpdate, whenNothingPlays: waitQuiet })
);
const startFirstImport = jest.fn();
jest.unstable_mockModule(
    fileURLToPath(new URL('./xtream-first-import-runtime.ts', import.meta.url)),
    () => ({ startXtreamFirstImport: startFirstImport })
);
const startSoundTracks = jest.fn();
jest.unstable_mockModule(
    fileURLToPath(
        new URL('./sound-tracks-reading-runtime.ts', import.meta.url)
    ),
    () => ({ startSoundTracksReading: startSoundTracks })
);
const startNotices = jest.fn();
jest.unstable_mockModule(
    fileURLToPath(new URL('./download-notices.ts', import.meta.url)),
    () => ({ startDownloadNotices: startNotices })
);
const { catalogReloadGate, provideXtreamDailyUpdate } =
    await import('./xtream-daily-update');
/** Stands for `PWA_CATALOG_RELOAD_GATE`: the app gives it this factory. */
const GATE = new InjectionToken<() => Promise<void>>('gate');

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
        startUpdate.mockReset();
        startFirstImport.mockReset();
        startSoundTracks.mockReset();
        startNotices.mockReset();
        TestBed.resetTestingModule();
    });

    it("loads the day's update after the preload's delay and hands it the app's injector, calling nothing to know it", async () => {
        const update = jest.fn();
        start({ xtreamUpdateCatalog: update, xtreamDailyUpdateStartMs: 0 });
        // The app does not wait for it.
        expect(startUpdate).not.toHaveBeenCalled();
        await pause();
        await pause();
        expect(startUpdate).toHaveBeenCalledTimes(1);
        expect(startUpdate.mock.calls[0][0]).toBe(
            TestBed.inject(EnvironmentInjector)
        );
        // 3B-COMPTE-NEUF-PREPARE: the new accounts' watch, from the same place.
        expect(startFirstImport).toHaveBeenCalledTimes(1);
        expect(startFirstImport.mock.calls[0][0]).toBe(
            TestBed.inject(EnvironmentInjector)
        );
        // The sound tracks read in the background, from the same place.
        expect(startSoundTracks.mock.calls).toEqual([
            [TestBed.inject(EnvironmentInjector)],
        ]);
        // Idea 150: the downloads' notifications, from the same place.
        expect(startNotices.mock.calls).toEqual([
            [TestBed.inject(EnvironmentInjector)],
        ]);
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
        start({
            xtreamUpdateCatalog: jest.fn(),
            xtreamDailyUpdateStartMs: null,
        });
        await pause();
        TestBed.resetTestingModule();
        start({ xtreamUpdateCatalog: jest.fn() });
        TestBed.resetTestingModule();
        start(undefined);
        await pause();
        await pause();
        expect(olderMethod).not.toHaveBeenCalled();
        expect(startUpdate).not.toHaveBeenCalled();
        expect(startFirstImport).not.toHaveBeenCalled();
        expect(startSoundTracks).not.toHaveBeenCalled();
        expect(startNotices).not.toHaveBeenCalled();
    });

    it("3R-TEL-CATALOGUE: the phone's lists wait until nothing plays, from the update's chunk, loaded only when a catalog changed", async () => {
        let quiet!: () => void;
        waitQuiet.mockReturnValue(
            new Promise<void>((resolve) => (quiet = resolve))
        );
        TestBed.configureTestingModule({
            providers: [{ provide: GATE, useFactory: catalogReloadGate }],
        });
        const gate = TestBed.inject(GATE);
        // Nothing loads nor waits before a changed catalog asks.
        await pause();
        expect(waitQuiet).not.toHaveBeenCalled();
        let opened = false;
        const asked = gate().then(() => (opened = true));
        await pause();
        expect(waitQuiet).toHaveBeenCalledTimes(1);
        expect(waitQuiet.mock.calls[0][0]).toBe(
            TestBed.inject(EnvironmentInjector)
        );
        // Something plays: the lists stay as they are.
        expect(opened).toBe(false);
        quiet();
        await asked;
        expect(opened).toBe(true);
        waitQuiet.mockReset();

        // The app gives it to the phone's data source.
        const config = readFileSync(
            fileURLToPath(new URL('./app.config.ts', import.meta.url)),
            'utf8'
        );
        expect(config).toMatch(
            /\{\s*provide:\s*PWA_CATALOG_RELOAD_GATE,\s*useFactory:\s*catalogReloadGate\s*\}/
        );
        // 4.47: and what looks at the lists it updated itself.
        expect(config).toMatch(
            /\{\s*provide:\s*PHONE_ARRIVALS,\s*useFactory:\s*phoneArrivals\s*\}/
        );
    });

    it('the startup files carry the delay alone: the rest waits in the chunk (R-octets-initiaux)', () => {
        const code = readFileSync(
            fileURLToPath(new URL('./xtream-daily-update.ts', import.meta.url)),
            'utf8'
        )
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        expect(code).not.toMatch(
            /xtreamUpdateCatalog|requestIdleCallback|runInInjectionContext|console\./
        );
    });
});
