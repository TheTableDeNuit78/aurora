import {
    HttpClient,
    provideHttpClient,
    withInterceptors,
    type HttpInterceptorFn,
} from '@angular/common/http';
import {
    HttpTestingController,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    catalogueOfCounts,
    keepPcCatalogueCounted,
    PC_CATALOGUE_TIMEOUT_MS,
    readPcCatalogue,
    type CountedCatalogue,
} from './pc-catalogue-counts';
import { pcCatalogueUrl } from './pc-catalogue-url';

const API_URL = 'http://pc.test:4334/api';
const XTREAM = {
    _id: 'server account/1',
    title: 'Salon',
    serverUrl: 'http://provider.test',
    username: 'u',
    password: 'p',
} as PlaylistMeta;
const BUREAU = {
    _id: 'account-2',
    title: 'Bureau',
    serverUrl: 'http://y.test',
    username: 'u',
    password: 'p',
} as PlaylistMeta;
const STALKER = {
    _id: 'stalker-1',
    title: 'Chalet',
    portalUrl: 'http://portal.test/c/',
    macAddress: '00:1A:79:00:00:01',
} as PlaylistMeta;
const M3U = {
    _id: 'm3u-1',
    title: 'Liste',
    url: 'https://a.test/1.m3u',
} as PlaylistMeta;
const countsUrl = (id: string) =>
    `${API_URL}/v1/aurora/catalog/${encodeURIComponent(id)}`;

/** As the phone that scanned the PC's QR: its server, kept on the device. */
async function connect(): Promise<void> {
    localStorage.setItem(
        CONNECTION_KEY,
        JSON.stringify({ apiUrl: API_URL, instanceId: 'synthetic-instance' })
    );
    await prepareSourceConnection();
}

/** The promise chain after a flush: the answer reaches its signal. */
const settle = async () => {
    for (let turn = 0; turn < 5; turn++) await Promise.resolve();
};

describe('the phone’s « Catalogue » box, from the PC’s server (T-TEL-COMPTES-CATALOGUE)', () => {
    let http: HttpTestingController;
    /** What the app's interceptor saw: the request goes its way. */
    let intercepted: string[];
    /** The lists the phone app keeps. */
    let countKeptLists: jest.Mock;

    beforeEach(() => {
        intercepted = [];
        countKeptLists = jest.fn();
        const sign: HttpInterceptorFn = (request, next) => {
            intercepted.push(request.url);
            return next(
                request.clone({ setHeaders: { 'x-synthetic-signed': '1' } })
            );
        };
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([sign])),
                provideHttpClientTesting(),
                {
                    provide: PwaXtreamDataSource,
                    useValue: { countKeptLists },
                },
            ],
        });
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(async () => {
        jest.useRealTimers();
        http.verify();
        localStorage.clear();
        await prepareSourceConnection();
    });

    describe('pcCatalogueUrl', () => {
        it('is null without the PC’s server', () => {
            expect(pcCatalogueUrl(XTREAM)).toBeNull();
        });

        it('asks for an Xtream account only, by its server id', async () => {
            await connect();
            expect(pcCatalogueUrl(XTREAM)).toBe(countsUrl(XTREAM._id));
            expect(pcCatalogueUrl(XTREAM)).toBe(
                `${API_URL}/v1/aurora/catalog/server%20account%2F1`
            );
            // The PC puts catalogs of its Xtream accounts only.
            expect(pcCatalogueUrl(STALKER)).toBeNull();
            expect(pcCatalogueUrl(M3U)).toBeNull();
        });

        it('is null in Electron, which counts in its own base', async () => {
            Object.defineProperty(window, 'electron', {
                configurable: true,
                value: {},
            });
            try {
                await connect();
                expect(pcCatalogueUrl(XTREAM)).toBeNull();
            } finally {
                delete (window as { electron?: unknown }).electron;
            }
        });
    });

    describe('catalogueOfCounts', () => {
        it('names the three counts as the box does', () => {
            expect(catalogueOfCounts({ live: 2, movie: 5, series: 1 })).toEqual(
                { movies: 5, series: 1, live: 2 }
            );
            expect(catalogueOfCounts({ live: 0, movie: 0, series: 0 })).toEqual(
                { movies: 0, series: 0, live: 0 }
            );
        });

        it('says « — » when one is missing', () => {
            expect(catalogueOfCounts({ live: 2, movie: null, series: 1 })).toBe(
                'unknown'
            );
            expect(catalogueOfCounts(null)).toBe('unknown');
        });
    });

    describe('readPcCatalogue', () => {
        const read = (url = countsUrl(XTREAM._id)) =>
            readPcCatalogue(TestBed.inject(HttpClient), url);

        it('reads the three counts through the app’s HttpClient and its interceptor', async () => {
            const answer = read();
            const request = http.expectOne(countsUrl(XTREAM._id));
            expect(request.request.method).toBe('GET');
            expect(request.request.headers.get('x-synthetic-signed')).toBe('1');
            expect(intercepted).toEqual([countsUrl(XTREAM._id)]);
            request.flush({ live: 2, movie: 5, series: 1 });
            await expect(answer).resolves.toEqual({
                movies: 5,
                series: 1,
                live: 2,
            });
        });

        it('says « — » for a 404, an outage, a body that is not three counts', async () => {
            const missing = read();
            http.expectOne(countsUrl(XTREAM._id)).flush(
                { code: 'no_catalog' },
                { status: 404, statusText: 'Not Found' }
            );
            await expect(missing).resolves.toBe('unknown');

            const outage = read();
            http.expectOne(countsUrl(XTREAM._id)).error(
                new ProgressEvent('error')
            );
            await expect(outage).resolves.toBe('unknown');

            for (const body of [
                'not json',
                { live: 2, movie: '5', series: 1 },
                { live: 2, movie: -1, series: 1 },
                { live: 2, series: 1 },
                [2, 5, 1],
            ]) {
                const wrong = read();
                http.expectOne(countsUrl(XTREAM._id)).flush(body);
                await expect(wrong).resolves.toBe('unknown');
            }

            const before = read();
            http.expectOne(countsUrl(XTREAM._id)).flush({
                live: 2,
                movie: null,
                series: 1,
            });
            await expect(before).resolves.toBe('unknown');
        });

        it('says « — » when the PC does not answer in time, never « … » for good', async () => {
            jest.useFakeTimers();
            const late = read();
            const request = http.expectOne(countsUrl(XTREAM._id));
            jest.advanceTimersByTime(PC_CATALOGUE_TIMEOUT_MS);
            await expect(late).resolves.toBe('unknown');
            expect(request.cancelled).toBe(true);
        });

        it('says « — » without an HttpClient', async () => {
            await expect(
                readPcCatalogue(null, countsUrl(XTREAM._id))
            ).resolves.toBe('unknown');
        });
    });

    describe('keepPcCatalogueCounted', () => {
        function page(canPrepareOpen = false) {
            const openAccount = signal<PlaylistMeta | null>(null);
            const countedHere = signal(canPrepareOpen);
            const phonePreparing = signal(false);
            const counted = signal<CountedCatalogue | null>(null);
            keepPcCatalogueCounted(
                { openAccount, canPrepareOpen: countedHere, phonePreparing },
                counted,
                TestBed.inject(Injector)
            );
            const open = (account: PlaylistMeta | null) => {
                openAccount.set(account);
                TestBed.tick();
            };
            const prepare = async (busy: boolean) => {
                phonePreparing.set(busy);
                TestBed.tick();
                await settle();
            };
            return { open, counted, countedHere, prepare };
        }

        it('asks once per opening; an answer for an account left is dropped', async () => {
            await connect();
            const t = page();
            t.open(XTREAM);
            const first = http.expectOne(countsUrl(XTREAM._id));

            // Bureau opened before the Salon's answer.
            t.open(BUREAU);
            const second = http.expectOne(countsUrl(BUREAU._id));
            first.flush({ live: 9, movie: 9, series: 9 });
            await settle();
            expect(t.counted()).toBeNull();
            second.flush({ live: 4, movie: 6, series: 2 });
            await settle();
            expect(t.counted()).toEqual({
                id: BUREAU._id,
                counts: { movies: 6, series: 2, live: 4 },
            });

            // The same account read again (a new object): nothing asked.
            t.open({ ...BUREAU });
            http.expectNone(countsUrl(BUREAU._id));

            // Opened again: one more request, no cache.
            t.open(XTREAM);
            http.expectOne(countsUrl(XTREAM._id)).flush({
                live: 2,
                movie: 5,
                series: 1,
            });
            await settle();
            expect(t.counted()).toEqual({
                id: XTREAM._id,
                counts: { movies: 5, series: 1, live: 2 },
            });
            t.open(BUREAU);
            http.expectOne(countsUrl(BUREAU._id)).error(
                new ProgressEvent('error')
            );
            await settle();
            expect(t.counted()).toEqual({ id: BUREAU._id, counts: 'unknown' });
        });

        it('asks nothing on the PC, for a Stalker portal or an M3U, or without the PC’s server', async () => {
            const offline = page();
            offline.open(XTREAM);
            http.expectNone(countsUrl(XTREAM._id));

            await connect();
            const pc = page(true);
            pc.open(XTREAM);
            const phone = page();
            phone.open(STALKER);
            phone.open(M3U);
            http.expectNone(() => true);
            expect(pc.counted()).toBeNull();
            expect(phone.counted()).toBeNull();
            expect(countKeptLists).not.toHaveBeenCalled();
        });

        it('in the phone app, without the PC: counted in the lists it keeps, « — » until they are all there (3.54)', async () => {
            const phone = globalThis as { AuroraPhone?: unknown };
            phone.AuroraPhone = { tell: jest.fn() };
            try {
                countKeptLists
                    .mockResolvedValueOnce({ live: 2, movie: 5, series: 1 })
                    .mockResolvedValueOnce(null);
                const t = page();
                t.open(XTREAM);
                await settle();
                expect(t.counted()).toEqual({
                    id: XTREAM._id,
                    counts: { movies: 5, series: 1, live: 2 },
                });
                t.open(BUREAU);
                await settle();
                expect(t.counted()).toEqual({
                    id: BUREAU._id,
                    counts: 'unknown',
                });
                t.open(STALKER);
                await settle();
                expect(countKeptLists.mock.calls).toEqual([
                    [XTREAM._id],
                    [BUREAU._id],
                ]);

                // Counted again once « Préparer » ends (4.15).
                countKeptLists.mockResolvedValue(null);
                t.open(BUREAU);
                await settle();
                await t.prepare(true);
                expect(t.counted()?.counts).toBe('unknown');
                countKeptLists.mockResolvedValue({
                    live: 3,
                    movie: 6,
                    series: 2,
                });
                await t.prepare(false);
                expect(t.counted()).toEqual({
                    id: BUREAU._id,
                    counts: { movies: 6, series: 2, live: 3 },
                });
            } finally {
                delete phone.AuroraPhone;
            }
        });
    });
});
