// The XtreamStore specs' shared setup (xtream.store.spec.ts and
// xtream.store.detail-failure.spec.ts): the playlist, a deferred promise,
// a wait, and the store with its test doubles.
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import {
    DataService,
    DatabaseService,
    PlaybackPositionRuntimeBridgeService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
    TmdbEnrichmentService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import {
    XTREAM_DATA_SOURCE,
    XtreamPlaylistData,
} from '../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../services/xtream-api.service';
import { XtreamUrlService } from '../services/xtream-url.service';
import { XtreamXmltvFallbackService } from '../services/xtream-xmltv-fallback.service';
import { XtreamStore } from './xtream.store';

export const PLAYLIST: XtreamPlaylistData = {
    id: 'playlist-b',
    name: 'Portal B',
    serverUrl: 'http://portal-b.example',
    username: 'demo',
    password: 'secret',
    type: 'xtream',
};

export function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, reject, resolve };
}

export async function waitForCondition(
    predicate: () => boolean,
    attempts = 20
): Promise<void> {
    for (let index = 0; index < attempts; index += 1) {
        if (predicate()) {
            return;
        }
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
    }

    throw new Error('Timed out waiting for test condition');
}

export function configureStore(
    xtreamApiService: {
        getSeriesInfo?: jest.Mock;
        getVodInfo: jest.Mock;
        getVodStream: jest.Mock;
    },
    dataSource = {
        getAllCategories: jest
            .fn()
            .mockResolvedValue([{ id: 7, xtream_id: 701 }]),
        getCategories: jest.fn().mockResolvedValue([]),
    },
    tmdbEnrichment: object = { isEnabled: jest.fn(() => false) }
) {
    TestBed.configureTestingModule({
        providers: [
            XtreamStore,
            { provide: MatSnackBar, useValue: { open: jest.fn() } },
            {
                provide: TranslateService,
                useValue: { instant: (key: string) => key },
            },
            { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
            { provide: XtreamApiService, useValue: xtreamApiService },
            { provide: DatabaseService, useValue: {} },
            { provide: PlaylistsService, useValue: {} },
            {
                provide: PlaybackPositionRuntimeBridgeService,
                useValue: {
                    onPlaybackPositionUpdate: jest.fn(() => jest.fn()),
                },
            },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsProviderEpg: false },
            },
            {
                provide: SettingsStore,
                useValue: {
                    preferUploadedEpgOverXtream: jest.fn(() => false),
                },
            },
            { provide: TmdbEnrichmentService, useValue: tmdbEnrichment },
            { provide: XtreamPendingRestoreService, useValue: {} },
            { provide: DataService, useValue: { sendIpcEvent: jest.fn() } },
            { provide: XtreamUrlService, useValue: {} },
            { provide: XtreamXmltvFallbackService, useValue: {} },
        ],
    });

    const store = TestBed.inject(XtreamStore);
    store.setCurrentPlaylist(PLAYLIST);
    return store;
}
