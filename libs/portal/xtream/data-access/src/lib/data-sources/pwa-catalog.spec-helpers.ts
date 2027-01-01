import { provideHttpClient } from '@angular/common/http';
import {
    HttpTestingController,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import type { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    PlaylistsService,
    SettingsStore,
    type XtreamOpenCatalog,
} from '@iptvnator/services';
import type {
    Playlist,
    XtreamUpdatePeriod,
} from '@iptvnator/shared/interfaces';
import { Store } from '@ngrx/store';
import { of } from 'rxjs';
import {
    XtreamApiService,
    type XtreamCredentials,
} from '../services/xtream-api.service';
import { createXtreamDetailsAnswerCache } from '../stores/xtream-details-request-guard';
import { XtreamKeptSheets } from '../stores/xtream-kept-sheets';
import {
    PHONE_ARRIVALS,
    type PhoneArrivalsCheck,
} from './phone-arrivals.token';
import type { PwaCatalogStore } from './pwa-catalog-cache';
import {
    PWA_CATALOG_RELOAD_GATE,
    PWA_CATALOG_STORE,
    PwaXtreamDataSource,
} from './pwa-xtream-data-source';

/**
 * What the specs of the catalogs a page keeps share: the PC's
 * (`pwa-xtream-catalog-cache.spec`) and the provider's own
 * (`provider-catalog-kept.spec`). Synthetic data only.
 */

export const ACCOUNT = 'server-account-1';
export const credentials: XtreamCredentials = {
    serverUrl: 'http://provider.test',
    username: 'synthetic-user',
    password: 'synthetic-password',
};

interface FakeRequest {
    result: unknown;
    onsuccess: (() => void) | null;
    onerror: (() => void) | null;
}

interface FakeOpenRequest extends FakeRequest {
    onupgradeneeded: (() => void) | null;
    onblocked: (() => void) | null;
}

interface FakeTransaction {
    oncomplete: (() => void) | null;
    onerror: (() => void) | null;
    onabort: (() => void) | null;
    objectStore(): FakeObjectStore;
}

interface FakeObjectStore {
    get(key: string): FakeRequest;
    put(value: unknown, key: string): FakeRequest;
    delete(key: string): FakeRequest;
    getAllKeys(): FakeRequest;
}

export interface FakeIndexedDb {
    readonly factory: IDBFactory;
    readonly open: jest.Mock;
    readonly records: Map<string, unknown>;
    /** Every answer to a `get`: a copy of its own, as a browser gives. */
    readonly answered: unknown[];
}

const later = (run: () => void) => setTimeout(run, 0);
export const copy = (value: unknown): unknown =>
    value === undefined ? undefined : JSON.parse(JSON.stringify(value));

/**
 * The little of IndexedDB the store uses, kept across « page loads » (each
 * new data source): a write is staged and lands only when its transaction
 * completes — once its last request answered —, as in a browser;
 * `failWrites` aborts every write (no room).
 */
export function fakeIndexedDb(
    options: { readonly failWrites?: boolean } = {}
): FakeIndexedDb {
    const records = new Map<string, unknown>();
    const answered: unknown[] = [];
    const stores = new Set<string>();
    const database = {
        objectStoreNames: { contains: (name: string) => stores.has(name) },
        createObjectStore: (name: string) => stores.add(name),
        close: () => undefined,
        transaction: (name: string, mode: string): FakeTransaction => {
            if (!stores.has(name)) throw new Error('NotFoundError');
            const staged: (() => void)[] = [];
            let waiting = 0;
            const answer = (result: () => unknown): FakeRequest => {
                const request: FakeRequest = {
                    result: undefined,
                    onsuccess: null,
                    onerror: null,
                };
                waiting++;
                later(() => {
                    request.result = result();
                    request.onsuccess?.();
                    if (--waiting > 0 || mode !== 'readwrite') return;
                    if (options.failWrites) {
                        transaction.onabort?.();
                        return;
                    }
                    for (const apply of staged) apply();
                    transaction.oncomplete?.();
                });
                return request;
            };
            const objectStore: FakeObjectStore = {
                get: (key) =>
                    answer(() => {
                        const read = copy(records.get(key));
                        answered.push(read);
                        return read;
                    }),
                put: (value, key) => {
                    const kept = copy(value);
                    staged.push(() => records.set(key, kept));
                    return answer(() => key);
                },
                delete: (key) => {
                    staged.push(() => records.delete(key));
                    return answer(() => undefined);
                },
                getAllKeys: () => answer(() => [...records.keys()]),
            };
            const transaction: FakeTransaction = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => objectStore,
            };
            return transaction;
        },
    };
    const open = jest.fn((): FakeOpenRequest => {
        const request: FakeOpenRequest = {
            result: database,
            onsuccess: null,
            onerror: null,
            onupgradeneeded: null,
            onblocked: null,
        };
        later(() => {
            if (!stores.has('catalogs')) request.onupgradeneeded?.();
            request.onsuccess?.();
        });
        return request;
    });
    return {
        factory: { open } as unknown as IDBFactory,
        open,
        records,
        answered,
    };
}

/** An IndexedDB that refuses everything, as a locked-down browser does. */
export const throwingIndexedDb = {
    open: () => {
        throw new Error('SecurityError');
    },
} as unknown as IDBFactory;

export async function settle(): Promise<void> {
    for (let turn = 0; turn < 25; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

export interface OpenCatalogMock extends XtreamOpenCatalog {
    readonly reloadCategories: jest.Mock;
    readonly reloadCachedContent: jest.Mock;
}

export function openCatalog(playlistId: string): OpenCatalogMock {
    return {
        playlistId: jest.fn(() => playlistId),
        updatePlaylist: jest.fn(),
        reloadCategories: jest.fn(() => Promise.resolve()),
        reloadCachedContent: jest.fn(() => Promise.resolve()),
    };
}

// Any catalogue row: a live channel has no title (it reads undefined).
export const titles = (items: readonly object[]) =>
    items.map((item) => ('title' in item ? item.title : undefined));

export interface CatalogApiMock {
    getStreams: jest.Mock;
    getCategories: jest.Mock;
}

/** A page opened over `store`: its data source, and what it asks the PC. */
export function loadCatalogPage({
    apiService,
    account,
    store,
    gate,
    frenchOnly,
    period,
    playlists,
    arrivals,
}: {
    readonly apiService: CatalogApiMock;
    readonly account: () => Partial<Playlist> | undefined;
    readonly store: PwaCatalogStore;
    readonly gate?: () => Promise<void>;
    readonly frenchOnly?: WritableSignal<boolean>;
    /** His choice in « Nouveautés », in the phone app. */
    readonly period?: WritableSignal<XtreamUpdatePeriod>;
    /** All his accounts, for what looks in each. */
    readonly playlists?: readonly Partial<Playlist>[];
    /** What the app looks for in the lists that came (4.47). */
    readonly arrivals?: PhoneArrivalsCheck;
}): { dataSource: PwaXtreamDataSource; http: HttpTestingController } {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
        providers: [
            provideHttpClient(),
            provideHttpClientTesting(),
            { provide: XtreamApiService, useValue: apiService },
            {
                provide: PlaylistsService,
                useValue: {
                    getPlaylistById: jest.fn(() => of(account())),
                    transformPlaylistMeta: jest.fn(() => of(null)),
                },
            },
            { provide: PWA_CATALOG_STORE, useValue: store },
            // The sheets opened since the page started: none.
            {
                provide: XtreamKeptSheets,
                useValue: { answers: createXtreamDetailsAnswerCache() },
            },
            ...(gate
                ? [{ provide: PWA_CATALOG_RELOAD_GATE, useValue: gate }]
                : []),
            ...(arrivals
                ? [{ provide: PHONE_ARRIVALS, useValue: arrivals }]
                : []),
            ...(frenchOnly || period
                ? [
                      {
                          provide: SettingsStore,
                          useValue: {
                              showFrenchContentOnly: frenchOnly,
                              phoneUpdatePeriod: period,
                          },
                      },
                  ]
                : []),
            ...(playlists
                ? [
                      {
                          provide: Store,
                          useValue: { select: () => of(playlists) },
                      },
                  ]
                : []),
        ],
    });
    return {
        dataSource: TestBed.inject(PwaXtreamDataSource),
        http: TestBed.inject(HttpTestingController),
    };
}
