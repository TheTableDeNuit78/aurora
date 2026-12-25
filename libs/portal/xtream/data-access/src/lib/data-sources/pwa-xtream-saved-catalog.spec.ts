import { provideHttpClient } from '@angular/common/http';
import {
    HttpTestingController,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { PlaylistsService } from '@iptvnator/services';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import type {
    AuroraCatalog,
    AuroraCatalogType,
} from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import {
    XtreamApiService,
    type XtreamCredentials,
} from '../services/xtream-api.service';
import type { PwaCatalogStore } from './pwa-catalog-cache';
import {
    PWA_CATALOG_STORE,
    PwaXtreamDataSource,
} from './pwa-xtream-data-source';

/**
 * 3R-DIRECT-VIDE-PORTAIL-INDISPO-F5 (Hugo's phone, 9 Dec 2026 at 19:13, the
 * provider down: « Portail indisponible — Le catalogue enregistré est
 * affiché », and Direct at « 0 chaînes · 0 avec programme »). While the
 * portal does not answer, the store shows the saved catalog: it asks the data
 * source whether it has one (`hasCategories`, `hasContent`), then reads it
 * (`getCachedCategories`, `getCachedContent`). On the phone, both reads were
 * always empty though the session held the PC's catalog; Films' lists were
 * looked for under `movies`, kept under `vod`; and a session that had not
 * opened a type yet had nothing, though the device kept the PC's catalog.
 * Synthetic data only.
 */

const API_URL = 'http://pc.test:4334/api';
const ACCOUNT = 'server-account-1';
const credentials: XtreamCredentials = {
    serverUrl: 'http://provider.test',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const catalogUrl = (type: string) =>
    `${API_URL}/v1/aurora/catalog/${ACCOUNT}/${type}`;

/** A catalog as the PC's database gives it: its own ids. */
function pcCatalog(
    type: AuroraCatalogType,
    titles: readonly string[]
): AuroraCatalog {
    return {
        version: `v-${type}`,
        type,
        categories: [
            {
                id: 7,
                name: type === 'live' ? 'Chaînes' : 'Films',
                playlist_id: 'pc-account-1',
                type: type === 'movie' ? 'movies' : type,
                xtream_id: 201,
                hidden: false,
            },
        ],
        items: titles.map((title, index) => ({
            id: 1000 + index,
            category_id: 7,
            title,
            rating: '7',
            added: '1700000000',
            poster_url: null,
            epg_channel_id: type === 'live' ? `guide-${index}` : null,
            tv_archive: null,
            tv_archive_duration: null,
            direct_source: null,
            xtream_id: 50 + index,
            type,
            backdrop_url: null,
            release_year: null,
        })),
    };
}

/** The device's kept catalogs, in memory. */
function keptCatalogs(): PwaCatalogStore & {
    readonly kept: Map<string, AuroraCatalog>;
} {
    const kept = new Map<string, AuroraCatalog>();
    return {
        kept,
        read: jest.fn(
            async (account: string, type: AuroraCatalogType) =>
                kept.get(`${account}:${type}`) ?? null
        ),
        write: jest.fn(async (account: string, catalog: AuroraCatalog) => {
            kept.set(`${account}:${catalog.type}`, catalog);
            return true;
        }),
        remove: jest.fn(async () => undefined),
    };
}

async function settle(): Promise<void> {
    for (let turn = 0; turn < 25; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

describe('PwaXtreamDataSource: the saved catalog while the portal does not answer', () => {
    let apiService: { getStreams: jest.Mock; getCategories: jest.Mock };
    let dataSource: PwaXtreamDataSource;
    let http: HttpTestingController;
    let store: ReturnType<typeof keptCatalogs>;

    const titles = (items: readonly object[]) =>
        items.map((item) => ('title' in item ? item.title : undefined));

    async function connectToPc(connected: boolean): Promise<void> {
        localStorage.clear();
        if (connected) {
            localStorage.setItem(
                CONNECTION_KEY,
                JSON.stringify({
                    apiUrl: API_URL,
                    instanceId: 'synthetic-instance',
                })
            );
        }
        await prepareSourceConnection();
    }

    function load(): void {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: XtreamApiService, useValue: apiService },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: jest.fn(() => of(undefined)),
                        transformPlaylistMeta: jest.fn(() => of(null)),
                    },
                },
                { provide: PWA_CATALOG_STORE, useValue: store },
            ],
        });
        dataSource = TestBed.inject(PwaXtreamDataSource);
        http = TestBed.inject(HttpTestingController);
    }

    /** The PC's check of a kept catalog, answered « not changed ». */
    async function answerChecksUnchanged(): Promise<void> {
        await settle();
        for (const check of http.match(() => true)) {
            check.flush(null, { status: 304, statusText: 'Not Modified' });
        }
        await settle();
    }

    beforeEach(async () => {
        await connectToPc(true);
        apiService = { getStreams: jest.fn(), getCategories: jest.fn() };
        store = keptCatalogs();
        load();
    });

    afterEach(async () => {
        await settle();
        http.verify();
        await connectToPc(false);
    });

    it('the session holds the PC catalog: the saved lists are those lists, not empty', async () => {
        store.kept.set(
            `${ACCOUNT}:live`,
            pcCatalog('live', ['Chaîne A', 'Chaîne B'])
        );
        const channels = await dataSource.getContent(
            ACCOUNT,
            credentials,
            'live'
        );
        const categories = await dataSource.getCategories(
            ACCOUNT,
            credentials,
            'live'
        );
        await answerChecksUnchanged();

        // The store's saved path reads what its normal path read.
        await expect(
            dataSource.getCachedContent(ACCOUNT, 'live')
        ).resolves.toBe(channels);
        await expect(
            dataSource.getCachedCategories(ACCOUNT, 'live')
        ).resolves.toBe(categories);
        expect(titles(channels)).toEqual(['Chaîne A', 'Chaîne B']);
        expect(categories).toEqual([
            expect.objectContaining({
                category_id: '201',
                category_name: 'Chaînes',
            }),
        ]);
        expect(apiService.getStreams).not.toHaveBeenCalled();
        expect(apiService.getCategories).not.toHaveBeenCalled();
    });

    it('Films: the lists kept under « vod » are found when asked as « movies »', async () => {
        store.kept.set(`${ACCOUNT}:movie`, pcCatalog('movie', ['Film A']));
        await dataSource.getContent(ACCOUNT, credentials, 'movie');
        await answerChecksUnchanged();
        const reads = (store.read as jest.Mock).mock.calls.length;

        await expect(dataSource.hasCategories(ACCOUNT, 'movies')).resolves.toBe(
            true
        );
        await expect(dataSource.hasContent(ACCOUNT, 'movie')).resolves.toBe(
            true
        );
        expect(
            titles(await dataSource.getCachedContent(ACCOUNT, 'movie'))
        ).toEqual(['Film A']);
        expect(await dataSource.getCachedCategories(ACCOUNT, 'vod')).toEqual([
            expect.objectContaining({ category_name: 'Films' }),
        ]);
        // On hand already: the device is not read again.
        expect(store.read).toHaveBeenCalledTimes(reads);
    });

    it('a type this session never opened: the catalog kept on the device, never the provider', async () => {
        store.kept.set(`${ACCOUNT}:live`, pcCatalog('live', ['Chaîne A']));
        expect(await dataSource.getCachedContent(ACCOUNT, 'live')).toEqual([]);

        await expect(dataSource.hasCategories(ACCOUNT, 'live')).resolves.toBe(
            true
        );
        await expect(dataSource.hasContent(ACCOUNT, 'live')).resolves.toBe(
            true
        );
        expect(
            titles(await dataSource.getCachedContent(ACCOUNT, 'live'))
        ).toEqual(['Chaîne A']);
        // One reading of the device for both questions.
        expect(store.read).toHaveBeenCalledTimes(1);
        expect(apiService.getStreams).not.toHaveBeenCalled();
        expect(apiService.getCategories).not.toHaveBeenCalled();
        await answerChecksUnchanged();
    });

    it('nothing kept: the PC is asked once, and its catalog is the saved one', async () => {
        const asked = dataSource.hasContent(ACCOUNT, 'series');
        await settle();
        http.expectOne(catalogUrl('series')).flush(
            pcCatalog('series', ['Série A'])
        );

        await expect(asked).resolves.toBe(true);
        await expect(dataSource.hasCategories(ACCOUNT, 'series')).resolves.toBe(
            true
        );
        expect(
            titles(await dataSource.getCachedContent(ACCOUNT, 'series'))
        ).toEqual(['Série A']);
        expect(apiService.getStreams).not.toHaveBeenCalled();
    });

    it('Films, nothing kept: asked as « movies », the PC is asked for its « movie » catalog', async () => {
        // 3R-CHAINE-F5-STRYKER-SURVIVANTS-F5 (pwa-xtream-data-source.ts:405):
        // the store says « movies », the PC's catalog is « movie ».
        const asked = dataSource.hasCategories(ACCOUNT, 'movies');
        await settle();
        http.expectOne(catalogUrl('movie')).flush(
            pcCatalog('movie', ['Film A'])
        );

        await expect(asked).resolves.toBe(true);
        expect(await dataSource.getCachedCategories(ACCOUNT, 'vod')).toEqual([
            expect.objectContaining({ category_name: 'Films' }),
        ]);
        expect(apiService.getCategories).not.toHaveBeenCalled();
    });

    it('the PC has no catalog of the type: nothing saved, and the provider is not asked', async () => {
        const asked = dataSource.hasContent(ACCOUNT, 'live');
        await settle();
        http.expectOne(catalogUrl('live')).flush(null, {
            status: 404,
            statusText: 'Not Found',
        });

        await expect(asked).resolves.toBe(false);
        expect(await dataSource.getCachedContent(ACCOUNT, 'live')).toEqual([]);
        expect(await dataSource.getCachedCategories(ACCOUNT, 'live')).toEqual(
            []
        );
        expect(apiService.getStreams).not.toHaveBeenCalled();
        expect(apiService.getCategories).not.toHaveBeenCalled();

        // Each opening of a section looks: the PC is not asked each time.
        await expect(dataSource.hasContent(ACCOUNT, 'live')).resolves.toBe(
            false
        );
        http.verify();

        // DEFAUT-TEL-LISTE-DU-PC-JAMAIS-REPRISE-F3 (24 Dec 2026): « nothing »
        // was kept for the session, « Réessayer » included. Forgotten, the
        // PC is asked again; the lists it gave are not.
        dataSource.forgetMissingLists(ACCOUNT);
        const again = dataSource.hasContent(ACCOUNT, 'live');
        await settle();
        http.expectOne(catalogUrl('live')).flush(
            pcCatalog('live', ['Chaîne A'])
        );
        await expect(again).resolves.toBe(true);
        dataSource.forgetMissingLists(ACCOUNT);
        await expect(
            dataSource.openAuroraCatalog(ACCOUNT, 'live', catalogUrl('live'))
        ).resolves.toBe(true);
        await settle();
        http.verify();
        expect(
            titles(await dataSource.getCachedContent(ACCOUNT, 'live'))
        ).toEqual(['Chaîne A']);
    });

    it('no PC to ask (a page not served by the PC): nothing saved, no request', async () => {
        await connectToPc(false);
        load();

        await expect(dataSource.hasContent(ACCOUNT, 'live')).resolves.toBe(
            false
        );
        await expect(dataSource.hasCategories(ACCOUNT, 'movies')).resolves.toBe(
            false
        );
        http.expectNone(() => true);
        expect(store.read).not.toHaveBeenCalled();
        expect(apiService.getStreams).not.toHaveBeenCalled();
    });

    it("this session's lists, from the provider before the PC was there: the PC is not asked for them", async () => {
        // 3R-CHAINE-F5-STRYKER-SURVIVANTS-F5 (pwa-xtream-data-source.ts:402
        // and :554): on hand already, neither the device nor the PC is read.
        await connectToPc(false);
        load();
        apiService.getCategories.mockResolvedValue([]);
        apiService.getStreams.mockResolvedValue([]);
        await dataSource.getCategories(ACCOUNT, credentials, 'vod');
        await dataSource.getContent(ACCOUNT, credentials, 'movie');
        await connectToPc(true);

        const hasLists = dataSource.hasCategories(ACCOUNT, 'movies');
        const hasTitles = dataSource.hasContent(ACCOUNT, 'movie');
        await settle();

        expect(store.read).not.toHaveBeenCalled();
        http.expectNone(() => true);
        await expect(hasLists).resolves.toBe(true);
        await expect(hasTitles).resolves.toBe(true);
    });
});
