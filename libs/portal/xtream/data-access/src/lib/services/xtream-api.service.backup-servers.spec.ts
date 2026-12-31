import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    DatabaseService,
    DataService,
    EpgPreferencesService,
    SettingsStore,
} from '@iptvnator/services';
import { PlaylistMeta, StreamFormat } from '@iptvnator/shared/interfaces';
import { XtreamApiService, XtreamCredentials } from './xtream-api.service';
import { XtreamServerMirrorsService } from './xtream-server-mirrors.service';
import { XtreamUrlService } from './xtream-url.service';

/**
 * C96-2 B, the renderer's half: an account with backup addresses sends them
 * with each request (`fallbackUrls`), the main process tries them and says
 * which one served (`servedBy`), and the requests and stream addresses that
 * follow go to that one. The account info always asks the principal first,
 * so the app goes back to it as soon as it answers again.
 */
const PRINCIPAL = 'http://main.example:8080';
const BACKUP_1 = 'http://backup-1.example:8080';
const BACKUP_2 = 'http://backup-2.example';

const account = {
    _id: 'xc-1',
    title: 'Fournisseur',
    serverUrl: `${PRINCIPAL}/`,
    username: 'hugo',
    password: 'secret',
    backupServerUrls: [BACKUP_1, BACKUP_2],
} as PlaylistMeta;

const credentials: XtreamCredentials = {
    serverUrl: PRINCIPAL,
    username: 'hugo',
    password: 'secret',
};

describe('XtreamApiService backup addresses (C96-2 B)', () => {
    let dataService: { sendIpcEvent: jest.Mock };
    let store: MockStore;
    let api: XtreamApiService;
    let mirrors: XtreamServerMirrorsService;

    const sent = (call: number) =>
        dataService.sendIpcEvent.mock.calls[call][1] as {
            url: string;
            fallbackUrls?: string[];
        };

    beforeEach(() => {
        dataService = { sendIpcEvent: jest.fn() };
        TestBed.configureTestingModule({
            providers: [
                provideMockStore(),
                { provide: DataService, useValue: dataService },
                {
                    provide: DatabaseService,
                    useValue: {
                        getAppState: jest.fn().mockResolvedValue(null),
                        setAppState: jest.fn().mockResolvedValue(undefined),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        streamFormat: signal(StreamFormat.TsStreamFormat),
                    },
                },
            ],
        });
        store = TestBed.inject(MockStore);
        store.overrideSelector(selectAllPlaylistsMeta, [account]);
        api = TestBed.inject(XtreamApiService);
        mirrors = TestBed.inject(XtreamServerMirrorsService);
    });

    it('sends exactly the old request for an account without backups', async () => {
        store.overrideSelector(selectAllPlaylistsMeta, [
            { ...account, backupServerUrls: undefined },
        ]);
        store.refreshState();
        dataService.sendIpcEvent.mockResolvedValue({ payload: [] });

        await api.getCategories(credentials, 'live');

        expect(sent(0).url).toBe(PRINCIPAL);
        expect(sent(0)).not.toHaveProperty('fallbackUrls');
    });

    it('sends the backups, then keeps the address that served for what follows', async () => {
        dataService.sendIpcEvent.mockResolvedValue({
            payload: [],
            servedBy: BACKUP_1,
        });

        await api.getCategories(credentials, 'live');
        expect(sent(0)).toMatchObject({
            url: PRINCIPAL,
            fallbackUrls: [BACKUP_1, BACKUP_2],
        });
        expect(mirrors.activeServer(credentials)).toBe(BACKUP_1);

        await api.getCategories(credentials, 'vod');
        expect(sent(1)).toMatchObject({
            url: BACKUP_1,
            fallbackUrls: [PRINCIPAL, BACKUP_2],
        });
    });

    it('asks the principal first for the account info, and goes back to it once it answers', async () => {
        mirrors.noteServedBy(credentials, BACKUP_1);
        dataService.sendIpcEvent.mockResolvedValue({
            payload: { user_info: { status: 'Active' } },
            servedBy: PRINCIPAL,
        });

        await api.getAccountInfo(credentials);

        expect(sent(0)).toMatchObject({
            url: PRINCIPAL,
            fallbackUrls: [BACKUP_1, BACKUP_2],
        });
        expect(mirrors.activeServer(credentials)).toBe(PRINCIPAL);
    });

    it('keeps the active address when a request fails', async () => {
        mirrors.noteServedBy(credentials, BACKUP_1);
        dataService.sendIpcEvent.mockResolvedValue({
            type: 'ERROR',
            message: 'no address serves',
            status: 500,
        });

        await expect(api.getCategories(credentials, 'live')).rejects.toThrow(
            'no address serves'
        );
        expect(mirrors.activeServer(credentials)).toBe(BACKUP_1);
    });

    it('keeps the active address when the EPG is off and its request is skipped', async () => {
        mirrors.noteServedBy(credentials, BACKUP_1);
        await TestBed.inject(EpgPreferencesService).apply(false);

        expect(await api.getShortEpg(credentials, 101)).toEqual([]);

        expect(dataService.sendIpcEvent).not.toHaveBeenCalled();
        expect(mirrors.activeServer(credentials)).toBe(BACKUP_1);
    });

    it('builds the stream addresses on the address that serves', () => {
        const urls = TestBed.inject(XtreamUrlService);
        expect(urls.constructLiveUrl(credentials, 101)).toBe(
            `${PRINCIPAL}/live/hugo/secret/101.ts`
        );

        mirrors.noteServedBy(credentials, BACKUP_1);

        expect(urls.constructLiveUrl(credentials, 101)).toBe(
            `${BACKUP_1}/live/hugo/secret/101.ts`
        );
    });
});
