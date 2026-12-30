import { EnvironmentInjector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { of } from 'rxjs';
import { AccountTitleCountriesService } from '@iptvnator/portal/shared/util';
import { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import {
    CatalogTitleMatchService,
    SettingsStore,
    TmdbPcRelayService,
    TmdbRuntimeService,
} from '@iptvnator/services';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import { provideHostedTmdb } from './hosted-tmdb';

/** This page served by a PC, as a phone that scanned its code. */
async function servedByPc(served: boolean): Promise<void> {
    if (served) {
        localStorage.setItem(
            CONNECTION_KEY,
            JSON.stringify({
                apiUrl: 'http://192.0.2.1:3000/api',
                instanceId: 'pc-1',
            })
        );
    } else {
        localStorage.removeItem(CONNECTION_KEY);
    }
    await prepareSourceConnection();
}

describe('provideHostedTmdb (3R-TEL-ACTEUR-TMDB-F5)', () => {
    const originalElectron = window.electron;
    const enabled = signal(true);
    const key = signal('CLE-DU-PC');
    let sent: (string | null)[];
    let start: jest.Mock;
    let matchKeptTitles: jest.Mock;
    let keptTitleCountries: jest.Mock;
    const frenchOnly = signal(true);
    const playlists = [
        { _id: 'xt-1', title: 'Mon compte', serverUrl: 'http://a' },
        { _id: 'm3u-1', title: 'Une liste' },
        {
            _id: 'stalker-1',
            title: 'Un portail',
            serverUrl: 'http://b',
            macAddress: '00:1A',
        },
        { _id: 'xt-2', serverUrl: 'http://c' },
    ];

    const boot = () => {
        TestBed.configureTestingModule({
            providers: [
                provideHostedTmdb(),
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => enabled() && key() !== '',
                        apiKey: () => key(),
                    },
                },
                { provide: TmdbPcRelayService, useValue: { start } },
                { provide: Store, useValue: { select: () => of(playlists) } },
                {
                    provide: PwaXtreamDataSource,
                    useValue: { matchKeptTitles, keptTitleCountries },
                },
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: frenchOnly },
                },
            ],
        });
        TestBed.inject(EnvironmentInjector);
        TestBed.tick();
    };

    beforeEach(() => {
        enabled.set(true);
        key.set('CLE-DU-PC');
        sent = [];
        start = jest.fn();
        matchKeptTitles = jest.fn(async (titles: readonly string[]) =>
            titles.map((queryTitle) => ({ queryTitle }))
        );
        frenchOnly.set(true);
        keptTitleCountries = jest.fn(async () => ({
            movie: ['|yaga (2026)'],
            series: [],
        }));
        window.electron = {
            hostedServerTmdbKey: async (value: string | null) => {
                sent.push(value);
            },
        } as unknown as typeof window.electron;
    });

    afterEach(async () => {
        TestBed.resetTestingModule();
        window.electron = originalElectron;
        await servedByPc(false);
    });

    it('lends the PC key at startup and at each change, null while TMDB is off, nothing at a startup without one', () => {
        key.set('');
        boot();
        expect(sent).toEqual([]);
        TestBed.resetTestingModule();
        key.set('CLE-DU-PC');
        boot();
        expect(sent).toEqual(['CLE-DU-PC']);
        TestBed.tick();
        expect(sent).toEqual(['CLE-DU-PC']);

        key.set('CLE-NEUVE');
        TestBed.tick();
        enabled.set(false);
        TestBed.tick();
        key.set('');
        enabled.set(true);
        TestBed.tick();
        expect(sent).toEqual(['CLE-DU-PC', 'CLE-NEUVE', null]);
        // The PC itself never follows another server's TMDB.
        expect(start).not.toHaveBeenCalled();
    });

    it('sends again after a failed send, and lives with an older preload', async () => {
        let fail = true;
        window.electron = {
            hostedServerTmdbKey: async (value: string | null) => {
                sent.push(value);
                if (fail) throw new Error('no handler yet');
            },
        } as unknown as typeof window.electron;
        boot();
        await Promise.resolve();
        fail = false;
        // Back to the same key at the next change: sent again, since the
        // first send failed.
        key.set('CLE-AUTRE');
        key.set('CLE-DU-PC');
        TestBed.tick();
        expect(sent).toEqual(['CLE-DU-PC', 'CLE-DU-PC']);

        TestBed.resetTestingModule();
        window.electron = {} as typeof window.electron;
        expect(() => boot()).not.toThrow();
        expect(start).not.toHaveBeenCalled();
    });

    it('on a phone, follows its PC and sends nothing', () => {
        Reflect.deleteProperty(window, 'electron');
        boot();
        expect(start).toHaveBeenCalledTimes(1);
        expect(sent).toEqual([]);
    });

    // 3R-TEL-ACCUEIL-TMDB-F5
    it('on a phone its PC serves, matches the catalogs it keeps, Xtream accounts only', async () => {
        Reflect.deleteProperty(window, 'electron');
        boot();
        const titleMatch = TestBed.inject(CatalogTitleMatchService);
        // A page no PC serves: nothing to match, but in the phone app, which
        // keeps the provider's own lists (3.51).
        expect(titleMatch.isAvailable).toBe(false);
        const phone = globalThis as { AuroraPhone?: unknown };
        phone.AuroraPhone = { tell: jest.fn() };
        expect(titleMatch.isAvailable).toBe(true);
        delete phone.AuroraPhone;
        expect(titleMatch.isAvailable).toBe(false);

        await servedByPc(true);
        expect(titleMatch.isAvailable).toBe(true);
        await expect(titleMatch.matchTitles(['Dune', 'Dune'])).resolves.toEqual(
            [{ queryTitle: 'Dune' }]
        );
        expect(matchKeptTitles).toHaveBeenCalledWith(
            ['Dune'],
            [
                { id: 'xt-1', name: 'Mon compte' },
                { id: 'xt-2', name: '' },
            ]
        );

        // The app torn down: the matcher goes with it.
        TestBed.resetTestingModule();
        expect(TestBed.inject(CatalogTitleMatchService).isAvailable).toBe(
            false
        );
    });

    // 4.35: « YAGA (2026) (CA) » on the phone's Home.
    it('on a phone its PC serves, its kept lists tell the countries apart, again under the other box', async () => {
        Reflect.deleteProperty(window, 'electron');
        boot();
        const films = () =>
            TestBed.inject(AccountTitleCountriesService).apart(
                'xt-1',
                'a',
                'movie'
            );
        expect(films()).toBeNull();

        await servedByPc(true);
        expect(films()?.size).toBe(0);
        await new Promise((resolve) => setTimeout(resolve));
        expect([...(films() ?? [])]).toEqual(['|yaga (2026)']);
        expect(keptTitleCountries.mock.calls).toEqual([['xt-1']]);
        frenchOnly.set(false);
        films();
        expect(keptTitleCountries).toHaveBeenCalledTimes(2);

        // The app torn down: the lists go with it.
        TestBed.resetTestingModule();
        expect(films()).toBeNull();
    });

    it('on the PC, its worker matches: no phone matcher', async () => {
        boot();
        await servedByPc(true);
        expect(TestBed.inject(CatalogTitleMatchService).isAvailable).toBe(
            false
        );
        expect(matchKeptTitles).not.toHaveBeenCalled();
    });

    it('is part of the app', () => {
        const config = readFileSync(
            fileURLToPath(new URL('./app.config.ts', import.meta.url)),
            'utf8'
        );
        expect(config).toMatch(/^\s+provideHostedTmdb\(\),$/m);
    });
});
