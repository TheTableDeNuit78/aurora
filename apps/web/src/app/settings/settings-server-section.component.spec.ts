import { fileURLToPath } from 'node:url';
import { EnvironmentInjector, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    SOURCE_SYNC_CAPABILITY,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    SourceSyncService,
    disconnectBrowserSourceConnection,
    saveBrowserSourceConnection,
} from '@iptvnator/services/source-sync';
import * as actualPairing from '../../qr-pairing';
import {
    answerSourceServer,
    checkSourceServer,
} from '../services/test-stubs/source-server-fetch.stub';

const readLocalSourcesForImport = jest.fn<Promise<Playlist[]>, []>();
const requestSourceServer = jest.fn();
// C278 a: the three syncs a typed code turns on, faked for each case; the
// mark is read and cleared by the real `enableSyncAfterQr`.
const syncLoaders = jest.fn();
const enableSyncAfterQr = jest.fn(actualPairing.enableSyncAfterQr);
jest.unstable_mockModule(
    fileURLToPath(new URL('../../qr-pairing.ts', import.meta.url)),
    () => ({ ...actualPairing, syncLoaders, enableSyncAfterQr })
);
const { SettingsServerSectionComponent } =
    await import('./settings-server-section.component');
const { QR_SYNC_PENDING_KEY } = actualPairing;

/** The phone's own `iptvnator` database, where its old sources stay. */
function ownDatabase(): IDBFactory {
    const open = () => {
        const request = {} as Record<string, unknown> & {
            onsuccess(): void;
        };
        void readLocalSourcesForImport().then((playlists) => {
            request['result'] = {
                objectStoreNames: { contains: () => true },
                close: () => undefined,
                transaction: () => ({
                    objectStore: () => ({
                        getAll: () => {
                            const read = {
                                result: playlists,
                                onsuccess: () => undefined,
                            };
                            queueMicrotask(() => read.onsuccess());
                            return read;
                        },
                    }),
                }),
            };
            request.onsuccess();
        });
        return request;
    };
    return { open } as unknown as IDBFactory;
}

/** The PC's server, answering as a browser connection expects. */
function serverAnswers(instanceId = 'nas', sourcesStatus = 200): jest.Mock {
    const asked = jest.fn(async (url: string) => {
        const instance = url.endsWith('/v1/instance');
        const status = instance ? 200 : sourcesStatus;
        return {
            ok: status === 200,
            status,
            json: async () =>
                instance
                    ? {
                          service: 'iptvnator',
                          apiVersion: 1,
                          storage: 'server',
                          instanceId,
                          capabilities: [SOURCE_SYNC_CAPABILITY],
                      }
                    : [],
        };
    });
    globalThis.fetch = asked as unknown as typeof fetch;
    return asked;
}

describe('source server settings', () => {
    let fixture: ComponentFixture<
        InstanceType<typeof SettingsServerSectionComponent>
    >;
    const originalElectron = window.electron;
    const originalFetch = globalThis.fetch;
    const originalIndexedDb = globalThis.indexedDB;
    const activeConnection = {
        apiUrl: 'https://nas.test/api',
        instanceId: 'nas',
    };
    const sync = {
        connection: activeConnection as typeof activeConnection | null,
        state: signal('connected'),
        stateKey: signal('SOURCE_SYNC.STATE_connected'),
        errorKey: signal<string | null>(null),
        lastSync: signal<number | null>(null),
        refresh: jest.fn(),
    };
    const local = {
        _id: 'local',
        title: 'Original source',
        serverUrl: 'https://provider.test',
        username: 'user',
        password: 'secret',
        favorites: ['private-favorite'],
        recentlyViewed: ['private-history'],
    } as unknown as Playlist;

    beforeEach(async () => {
        jest.clearAllMocks();
        sync.connection = activeConnection;
        sync.state.set('connected');
        sync.errorKey.set(null);
        sync.refresh.mockResolvedValue(undefined);
        (readLocalSourcesForImport as jest.Mock).mockResolvedValue([local]);
        (requestSourceServer as jest.Mock).mockResolvedValue({ status: 201 });
        syncLoaders.mockReturnValue([]);
        // The phone: the page the PC serves, linked to it.
        window.electron = undefined as unknown as typeof window.electron;
        globalThis.indexedDB = ownDatabase();
        localStorage.setItem(
            'iptvnator:source-server',
            JSON.stringify(activeConnection)
        );
        await prepareSourceConnection();
        checkSourceServer(activeConnection.instanceId);
        answerSourceServer(requestSourceServer);
        await TestBed.configureTestingModule({
            imports: [
                SettingsServerSectionComponent,
                TranslateModule.forRoot(),
            ],
            providers: [{ provide: SourceSyncService, useValue: sync }],
        }).compileComponents();
        fixture = TestBed.createComponent(SettingsServerSectionComponent);
        fixture.detectChanges();
    });
    afterEach(async () => {
        window.electron = originalElectron;
        globalThis.fetch = originalFetch;
        globalThis.indexedDB = originalIndexedDb;
        TestBed.resetTestingModule();
        localStorage.clear();
        sessionStorage.clear();
        await prepareSourceConnection();
    });

    function createDisconnectedSettings() {
        sync.connection = null;
        sync.state.set('local');
        const disconnected = TestBed.createComponent(
            SettingsServerSectionComponent
        );
        disconnected.detectChanges();
        return disconnected;
    }

    // On a phone held upright, « Serveur » is « Connexion au PC », as in the
    // navigation (Hugo, 7 Dec 2026 at 21:36, #2188; choice C395 c): the page's
    // own head says it there (settings-page-head, 3R-TEL-REGLAGES-F5), so the
    // section does not say it twice.
    describe('its title', () => {
        const hadMatchMedia = Object.prototype.hasOwnProperty.call(
            globalThis,
            'matchMedia'
        );
        const originalMatchMedia = globalThis.matchMedia;
        const title = (host: HTMLElement) =>
            host.querySelector('.server-page-header h1')?.textContent;

        afterEach(() => {
            if (hadMatchMedia) {
                Object.defineProperty(globalThis, 'matchMedia', {
                    configurable: true,
                    writable: true,
                    value: originalMatchMedia,
                });
            } else {
                delete (globalThis as Partial<typeof globalThis>).matchMedia;
            }
        });

        it('is « Serveur » on the PC, left to the page’s head on a phone held upright', () => {
            expect(title(fixture.nativeElement)).toBe('SOURCE_SYNC.TITLE');
            // C531 A (Hugo #2347: « sup »): no « À propos » beside it.
            expect(
                fixture.nativeElement.querySelector('.server-page-header')
                    .children.length
            ).toBe(1);

            Object.defineProperty(globalThis, 'matchMedia', {
                configurable: true,
                writable: true,
                value: (query: string) =>
                    ({
                        matches: query === TOUCH_PHONE_MEDIA,
                        addEventListener: () => undefined,
                        removeEventListener: () => undefined,
                    }) satisfies Pick<
                        MediaQueryList,
                        'matches' | 'addEventListener' | 'removeEventListener'
                    >,
            });
            const phone = TestBed.createComponent(
                SettingsServerSectionComponent
            );
            phone.detectChanges();

            expect(title(phone.nativeElement)).toBeUndefined();
            // Nothing left in its header (its « À propos » gone, C531 A):
            // no empty header above the page's first group.
            expect(
                phone.nativeElement.querySelector('.server-page-header')
            ).toBeNull();
            phone.destroy();
        });
    });

    // C572 A (Hugo, 18 Dec 2026 at 13:47): the PC shares its library, it
    // never joins another server.
    it('asks for an address and a code on the phone, never on the PC', async () => {
        const form = (host: HTMLElement) =>
            ['url', 'token', 'connect'].filter((id) =>
                host.querySelector(`[data-test-id="source-server-${id}"]`)
            );
        expect(form(fixture.nativeElement)).toEqual([
            'url',
            'token',
            'connect',
        ]);
        expect(
            fixture.nativeElement.querySelector('app-settings-hosted-server')
        ).toBeNull();

        sync.connection = null;
        sync.state.set('local');
        window.electron = {
            hostedServerControl: jest.fn().mockResolvedValue({
                state: 'running',
                localUrl: 'http://127.0.0.1:4334',
            }),
            hostedServerAccessCode: jest.fn().mockResolvedValue('123456'),
        } as unknown as typeof window.electron;
        const pc = TestBed.createComponent(SettingsServerSectionComponent);
        pc.detectChanges();
        await pc.whenStable();
        pc.detectChanges();

        expect(
            pc.nativeElement.querySelector('app-settings-hosted-server')
        ).not.toBeNull();
        expect(form(pc.nativeElement)).toEqual([]);
        expect(
            pc.nativeElement.querySelector(
                '[data-test-id="hosted-server-connect"]'
            )
        ).toBeNull();
        pc.destroy();
    });

    it('shows connection status and editable API address', () => {
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="source-server-state"]'
            ).textContent
        ).toContain('SOURCE_SYNC.STATE_connected');
        expect(fixture.componentInstance.urlControl.value).toBe(
            'https://nas.test/api'
        );
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="source-server-connect"]'
            )
        ).not.toBeNull();
    });

    it('shows that a manual check is running and then reports the connection problem', async () => {
        let finishCheck!: () => void;
        sync.refresh.mockReturnValueOnce(
            new Promise<void>((resolve) => {
                finishCheck = resolve;
            })
        );
        const root = fixture.nativeElement as HTMLElement;
        const status = root.querySelector(
            '[data-test-id="source-server-state"]'
        );
        root.querySelector<HTMLButtonElement>(
            '[data-test-id="source-server-refresh"]'
        )?.click();
        fixture.detectChanges();
        expect(status?.textContent).toContain('SOURCE_SYNC.STATE_connecting');

        sync.state.set('offline');
        sync.errorKey.set('SOURCE_SYNC.INSTANCE_CHANGED');
        finishCheck();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(status?.textContent).toContain('SOURCE_SYNC.INSTANCE_CHANGED');
    });

    it('previews the preserved local sources before sending anything', async () => {
        await fixture.componentInstance.previewImport();
        expect(fixture.componentInstance.preview()).toEqual([local]);
        expect(requestSourceServer).not.toHaveBeenCalled();
    });

    it('shows a compact dismissible empty preview without an empty list or import action', async () => {
        readLocalSourcesForImport.mockResolvedValueOnce([]);
        await fixture.componentInstance.previewImport();
        fixture.detectChanges();
        const preview = fixture.nativeElement.querySelector(
            '[data-test-id="source-server-import-preview"]'
        );
        expect(preview.querySelector('[role="status"]').textContent).toContain(
            'SOURCE_SYNC.IMPORT_EMPTY'
        );
        expect(preview.querySelector('ul')).toBeNull();
        expect(
            preview.querySelector(
                '[data-test-id="source-server-import-confirm"]'
            )
        ).toBeNull();
        preview
            .querySelector('[data-test-id="source-server-import-close"]')
            .click();
        fixture.detectChanges();
        expect(fixture.componentInstance.preview()).toBeNull();
        expect(requestSourceServer).not.toHaveBeenCalled();
    });

    it('imports definitions with fresh IDs while leaving favorites and history local', async () => {
        const component = fixture.componentInstance;
        await component.previewImport();
        await component.importSources();
        expect(requestSourceServer).toHaveBeenCalledWith({
            operation: 'create',
            id: expect.any(String),
            source: {
                id: expect.any(String),
                title: local.title,
                kind: 'xtream',
                serverUrl: local.serverUrl,
                username: local.username,
                password: local.password,
            },
        });
        expect(
            JSON.stringify((requestSourceServer as jest.Mock).mock.calls)
        ).not.toContain('private');
        expect(local._id).toBe('local');
        expect(component.preview()).toBeNull();
        expect(component.message()).toBe('SOURCE_SYNC.IMPORTED');
        expect(sync.refresh).toHaveBeenCalled();
    });

    it('imports sources when randomUUID is absent on a plain-HTTP LAN page', async () => {
        const previous = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
        Object.defineProperty(crypto, 'randomUUID', {
            configurable: true,
            value: undefined,
        });
        try {
            await fixture.componentInstance.previewImport();
            await fixture.componentInstance.importSources();
            expect(requestSourceServer).toHaveBeenCalledWith(
                expect.objectContaining({
                    operation: 'create',
                    id: expect.stringMatching(
                        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
                    ),
                })
            );
            expect(fixture.componentInstance.message()).toBe(
                'SOURCE_SYNC.IMPORTED'
            );
        } finally {
            if (previous) Object.defineProperty(crypto, 'randomUUID', previous);
            else Reflect.deleteProperty(crypto, 'randomUUID');
        }
    });
    it.each([
        [503, 'SOURCE_SYNC.OFFLINE'],
        [413, 'SOURCE_SYNC.IMPORT_FAILED'],
    ])(
        'keeps an import failed by %s available for an idempotent retry',
        async (status, message) => {
            (requestSourceServer as jest.Mock).mockResolvedValueOnce({
                status,
            });
            const component = fixture.componentInstance;
            await component.previewImport();
            await component.importSources();
            expect(component.preview()).toEqual([local]);
            expect(component.message()).toBe(message);
            expect(sync.refresh).not.toHaveBeenCalled();
        }
    );

    it('disables the import action when the NAS cannot accept writes', () => {
        sync.state.set('offline');
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="source-server-import"]'
            ).disabled
        ).toBe(true);
    });

    // The address of the app gains /api; the one in use is asked as it is.
    it.each([
        ['https://nas.test/iptvnator', 'https://nas.test/iptvnator/api'],
        ['https://nas.test/backend', 'https://nas.test/backend', true],
        ['http://127.0.0.1:3347', 'http://127.0.0.1:3347', true],
    ])(
        'asks the server typed as %s at %s, and clears the code',
        async (typed, asked, current = false) => {
            const original = activeConnection.apiUrl;
            const fetched = serverAnswers();
            const component = fixture.componentInstance;
            component.reloadPage = jest.fn();
            try {
                if (current) activeConnection.apiUrl = typed;
                component.urlControl.setValue(typed);
                component.token = 'new-token';
                await component.connect();
            } finally {
                activeConnection.apiUrl = original;
            }
            expect(fetched.mock.calls.map(([url]) => url)).toEqual([
                `${asked}/v1/instance`,
                `${asked}/v1/sources`,
            ]);
            expect(component.message()).toBe('');
            expect(component.token).toBe('');
            expect(component.busy()).toBe(false);
        }
    );

    it('shows a refused code without leaking raw errors or confirming connection', async () => {
        const fetched = serverAnswers('nas', 401);
        const component = fixture.componentInstance;
        component.token = 'bad-token';
        await component.connect();
        expect(fetched).toHaveBeenCalledTimes(2);
        expect(component.message()).toBe('SOURCE_SYNC.LOCKED');
        expect(component.token).toBe('bad-token');
        expect(sync.refresh).not.toHaveBeenCalled();
    });

    it.each([
        'nas',
        'ftp://nas.test',
        'https://user:secret@nas.test',
        'https://nas.test?token=secret',
        'https://nas.test/#settings',
    ])('rejects invalid address %s before contacting it', async (url) => {
        globalThis.fetch = jest.fn();
        const component = fixture.componentInstance;
        component.urlControl.setValue(url);
        component.token = 'keep-token';
        await component.connect();
        fixture.detectChanges();
        expect(globalThis.fetch).not.toHaveBeenCalled();
        expect(component.urlControl.touched).toBe(true);
        expect(component.urlControl.invalid).toBe(true);
        expect(component.token).toBe('keep-token');
        expect(
            fixture.nativeElement.querySelector('mat-error').textContent
        ).toContain('SOURCE_SYNC.URL_INVALID');
    });

    it('announces a pending connection, prevents duplicate attempts and keeps input after network failure', async () => {
        let reject!: (error: Error) => void;
        globalThis.fetch = jest.fn().mockImplementation(
            () =>
                new Promise((_resolve, fail) => {
                    reject = fail;
                })
        );
        const component = fixture.componentInstance;
        component.token = 'keep-token';
        const pending = component.connect();
        await component.connect();
        fixture.detectChanges();
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="source-server-connect"]'
            ).textContent
        ).toContain('SOURCE_SYNC.STATE_connecting');
        expect(
            fixture.nativeElement.querySelector(
                '[role="status"][data-test-id="source-server-message"]'
            ).textContent
        ).toContain('SOURCE_SYNC.STATE_connecting');
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="source-server-url"]'
            ).readOnly
        ).toBe(true);
        reject(new TypeError('Failed to fetch'));
        await pending;
        fixture.detectChanges();
        expect(component.message()).toBe('SOURCE_SYNC.CONNECTION_FAILED');
        expect(component.token).toBe('keep-token');
        expect(component.busy()).toBe(false);
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="source-server-url"]'
            ).readOnly
        ).toBe(false);
    });

    // C531 A (Hugo #2347, 16 Dec 2026: « À propos de la synchronisation par
    // serveur : sup »): its box and the two links that led to IPTVnator's
    // GitHub (its docker README) are gone; the page links nowhere outside.
    it.each([
        ['connected', true],
        ['disconnected', false],
    ])(
        'links nowhere outside the app, nor opens IPTVnator’s « À propos » (%s)',
        (_label, connected) => {
            const page = connected ? fixture : createDisconnectedSettings();
            const host: HTMLElement = page.nativeElement;
            expect(host.querySelector('.server-header h2')).not.toBeNull();
            expect(host.querySelectorAll('a').length).toBe(0);
            expect(host.querySelector('[aria-haspopup="dialog"]')).toBeNull();
            expect(host.textContent).not.toContain('ABOUT');
            expect(host.textContent).not.toContain('GUIDE');
        }
    );

    it.each([401, 403])(
        'identifies an access challenge during discovery (%s)',
        async (status) => {
            globalThis.fetch = jest
                .fn()
                .mockResolvedValue({ ok: false, status });
            fixture.componentInstance.token = 'keep-token';
            await fixture.componentInstance.connect();
            expect(fixture.componentInstance.message()).toBe(
                'SOURCE_SYNC.LOCKED'
            );
            expect(fixture.componentInstance.token).toBe('keep-token');
        }
    );

    it('identifies an incompatible response without exposing its body', async () => {
        fixture.componentInstance.urlControl.setValue('https://other-nas.test');
        globalThis.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: () =>
                Promise.reject(new SyntaxError('private server response')),
        });
        await fixture.componentInstance.connect();
        expect(fixture.componentInstance.message()).toBe(
            'SOURCE_SYNC.INCOMPATIBLE'
        );
    });

    it('refreshes an unchanged connection without replacing its token or reloading', async () => {
        globalThis.fetch = jest.fn();
        fixture.componentInstance.urlControl.setValue('https://nas.test');
        await fixture.componentInstance.connect();
        expect(sync.refresh).toHaveBeenCalledTimes(1);
        expect(globalThis.fetch).not.toHaveBeenCalled();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="source-server-connect"]'
            ).disabled
        ).toBe(true);
    });

    it('clears the forgotten browser selection and restores focus to the address', async () => {
        saveBrowserSourceConnection(activeConnection, 'synthetic-token');
        disconnectBrowserSourceConnection();
        const disconnected = createDisconnectedSettings();
        const component = disconnected.componentInstance;
        const root = disconnected.nativeElement as HTMLElement;
        const input = root.querySelector<HTMLInputElement>(
            '[data-test-id="source-server-url"]'
        );
        if (!input) throw new Error('Expected a server address input');

        component.forgetServer(input);
        disconnected.detectChanges();

        expect(component.urlControl.value).toBe('');
        expect(component.savedConnection()).toBeNull();
        expect(document.activeElement).toBe(input);
    });

    it('keeps edited settings while forgetting the previous server', () => {
        saveBrowserSourceConnection(activeConnection, 'synthetic-token');
        disconnectBrowserSourceConnection();
        const { componentInstance: component } = createDisconnectedSettings();
        component.urlControl.setValue('https://other.test/api');
        component.token = 'new-token';
        const input = document.createElement('input');

        const refused = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('Storage unavailable');
            });
        try {
            component.forgetServer(input);
        } finally {
            refused.mockRestore();
        }
        expect(component.savedConnection()?.apiUrl).toBe(
            activeConnection.apiUrl
        );
        expect(component.message()).toBe('SOURCE_SYNC.REQUEST_FAILED');

        component.forgetServer(input);
        expect(component.savedConnection()).toBeNull();
        expect(component.urlControl.value).toBe('https://other.test/api');
        expect(component.token).toBe('new-token');
    });

    // C278 a (Hugo, 1 Dec 2026 18:31): a code typed by hand turns on the three
    // syncs with the PC, as the QR does.
    describe('a code typed on the phone', () => {
        type Settings = InstanceType<typeof SettingsServerSectionComponent>;
        let runtimes: ReturnType<typeof fakeRuntime>[];

        function fakeRuntime() {
            let on = false;
            return {
                enabled: jest.fn(() => on),
                setEnabled: jest.fn(async (value: boolean) => {
                    on = value;
                }),
            };
        }

        /** Stubs the reload, and keeps the mark as it was at that moment. */
        function watchReload(component: Settings): (string | null)[] {
            const marks: (string | null)[] = [];
            component.reloadPage = jest.fn(() => {
                marks.push(localStorage.getItem(QR_SYNC_PENDING_KEY));
            });
            return marks;
        }

        beforeEach(() => {
            localStorage.clear();
            sessionStorage.clear();
            runtimes = [fakeRuntime(), fakeRuntime(), fakeRuntime()];
            syncLoaders.mockReturnValue(
                runtimes.map((runtime) => () => Promise.resolve(runtime))
            );
        });
        afterEach(() => {
            localStorage.clear();
            sessionStorage.clear();
        });

        it('marks a new server joined with a typed code before the page reloads', async () => {
            serverAnswers('pc');
            const component = fixture.componentInstance;
            const marks = watchReload(component);
            component.urlControl.setValue('https://pc.test');
            component.token = '123 456';

            await component.connect();

            expect(component.message()).toBe('');
            expect(globalThis.fetch).toHaveBeenCalledWith(
                expect.stringMatching(/\/v1\/sources$/),
                expect.objectContaining({
                    headers: { Authorization: 'Bearer 123456' },
                })
            );
            expect(marks).toEqual(['1']);
            expect(component.token).toBe('');
            // The page that loads again turns them on (`main.ts`).
            expect(enableSyncAfterQr).not.toHaveBeenCalled();
        });

        it('turns on favourites, history and Continue watching on the same server', async () => {
            serverAnswers();
            const component = fixture.componentInstance;
            const marks = watchReload(component);
            component.token = '123456';

            await component.connect();

            expect(marks).toEqual([]);
            expect(sync.refresh).toHaveBeenCalledTimes(1);
            expect(syncLoaders).toHaveBeenCalledTimes(1);
            expect(syncLoaders).toHaveBeenCalledWith(
                expect.any(EnvironmentInjector)
            );
            expect(enableSyncAfterQr).toHaveBeenCalledTimes(1);
            expect(enableSyncAfterQr.mock.calls[0][0]).toBe(localStorage);
            expect(await enableSyncAfterQr.mock.results[0].value).toBe(true);
            for (const runtime of runtimes)
                expect(runtime.setEnabled.mock.calls).toEqual([[true]]);
            // All three on: nothing left for the next start.
            expect(localStorage.getItem(QR_SYNC_PENDING_KEY)).toBeNull();
        });

        it('keeps the mark for the next start when the PC is not reached after the code', async () => {
            serverAnswers();
            sync.refresh.mockImplementationOnce(async () => {
                sync.state.set('offline');
            });
            const component = fixture.componentInstance;
            component.token = '123456';

            await component.connect();

            expect(enableSyncAfterQr).not.toHaveBeenCalled();
            expect(localStorage.getItem(QR_SYNC_PENDING_KEY)).toBe('1');
        });

        it('leaves the syncs as they are on a reconnection with the saved code', async () => {
            saveBrowserSourceConnection(activeConnection, 'synthetic-token');
            disconnectBrowserSourceConnection();
            const fetched = serverAnswers();
            const disconnected = createDisconnectedSettings();
            const component = disconnected.componentInstance;
            const marks = watchReload(component);
            expect(component.isSavedServer()).toBe(true);
            expect(component.token).toBe('');
            expect(component.urlControl.value).toBe(activeConnection.apiUrl);
            expect(disconnected.nativeElement.textContent).toContain(
                'SOURCE_SYNC.RECONNECT'
            );

            await component.connect();

            expect(component.message()).toBe('');
            expect(marks).toEqual([null]);
            expect(fetched).toHaveBeenLastCalledWith(
                `${activeConnection.apiUrl}/v1/sources`,
                expect.objectContaining({
                    headers: {
                        Authorization: 'Bearer synthetic-token',
                        'X-IPTVnator-Instance-Id': activeConnection.instanceId,
                    },
                })
            );
            expect(enableSyncAfterQr).not.toHaveBeenCalled();
            for (const runtime of runtimes)
                expect(runtime.setEnabled).not.toHaveBeenCalled();
        });

        it.each(['https://pc.test', 'https://nas.test/api'])(
            'leaves no mark when the code is refused by %s',
            async (url) => {
                globalThis.fetch = jest
                    .fn()
                    .mockResolvedValue({ ok: false, status: 401 });
                const component = fixture.componentInstance;
                const marks = watchReload(component);
                component.urlControl.setValue(url);
                component.token = '123456';

                await component.connect();

                expect(component.message()).toBe('SOURCE_SYNC.LOCKED');
                expect(component.token).toBe('123456');
                expect(marks).toEqual([]);
                expect(localStorage.getItem(QR_SYNC_PENDING_KEY)).toBeNull();
                expect(enableSyncAfterQr).not.toHaveBeenCalled();
            }
        );

        it('still reloads onto the new server when the storage refuses the mark', async () => {
            serverAnswers('pc');
            const setItem = Storage.prototype.setItem;
            const refuse = jest
                .spyOn(Storage.prototype, 'setItem')
                .mockImplementation(function (
                    this: Storage,
                    key: string,
                    value: string
                ) {
                    if (key === QR_SYNC_PENDING_KEY)
                        throw new Error('QuotaExceededError');
                    setItem.call(this, key, value);
                });
            try {
                const component = fixture.componentInstance;
                const marks = watchReload(component);
                component.urlControl.setValue('https://pc.test');
                component.token = '123456';

                await component.connect();

                expect(component.message()).toBe('');
                expect(marks).toEqual([null]);
            } finally {
                refuse.mockRestore();
            }
        });
    });
});
