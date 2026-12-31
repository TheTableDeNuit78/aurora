import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import {
    M3uPlaylistsShownService,
    PlaylistActions,
    StalkerPortalsShownService,
} from '@iptvnator/m3u-state';
import { DataService, SettingsStore } from '@iptvnator/services';
import { Playlist } from '@iptvnator/shared/interfaces';
import { WelcomeAccountComponent } from './welcome-account.component';

type IpcPayload = { url?: string; params?: Record<string, string> };

const ACTIVE = {
    payload: {
        user_info: {
            auth: 1,
            status: 'Active',
            exp_date: '1804982400',
            max_connections: '2',
        },
    },
};

/**
 * 3B-BIENVENUE-MAQUETTE — the acceptance tests written by window 1 (d),
 * posed as given: the welcome checks while typed, then adds.
 */
describe('WelcomeAccountComponent', () => {
    let fixture: ComponentFixture<WelcomeAccountComponent>;
    let ipc: jest.Mock;
    let probe: jest.Mock;
    let fetchDef: jest.Mock;
    let dispatch: jest.Mock;
    let updateSettings: jest.Mock;
    let xtreamReply: (payload: IpcPayload) => Promise<unknown>;
    let emitted: string[];
    // « Portails Stalker » (C546 D): shown here unless a test hides it.
    const stalkerShown = signal(true);
    // « Playlists M3U » (#3309): the same.
    const m3uShown = signal(true);

    const el = (id: string) =>
        fixture.nativeElement.querySelector(
            `[data-test-id="${id}"]`
        ) as HTMLElement | null;
    const input = (id: string) => el(id) as HTMLInputElement;
    const type = (id: string, text: string) => {
        const field = input(id);
        field.value = text;
        field.dispatchEvent(new Event('input'));
        fixture.detectChanges();
    };
    const click = (id: string) => {
        (el(id) as HTMLElement).click();
        fixture.detectChanges();
    };
    const check = (id: string) =>
        el(`welcome-check-${id}`)?.getAttribute('data-state');
    const text = (id: string) => el(id)?.textContent ?? '';
    const advance = async (ms: number) => {
        await jest.advanceTimersByTimeAsync(ms);
        // The answers' promise chains (guard reset, then request) settle.
        for (let turn = 0; turn < 20; turn++) await Promise.resolve();
        fixture.detectChanges();
    };
    const fillAccount = (password = 'p') => {
        type('welcome-server', 'http://demo.example:8080');
        type('welcome-username', 'u');
        type('welcome-password', password);
    };

    beforeEach(() => {
        jest.useFakeTimers();
        xtreamReply = () => Promise.resolve({ payload: {} });
        ipc = jest.fn((kind: string, payload: IpcPayload) =>
            kind === 'XTREAM_REQUEST'
                ? xtreamReply(payload)
                : Promise.resolve({ success: true })
        );
        probe = jest.fn(() => new Promise(() => undefined));
        fetchDef = jest.fn();
        dispatch = jest.fn();
        updateSettings = jest.fn().mockResolvedValue(undefined);
        stalkerShown.set(true);
        m3uShown.set(true);
        TestBed.configureTestingModule({
            imports: [WelcomeAccountComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: DataService,
                    useValue: {
                        sendIpcEvent: ipc,
                        probePlaylistUrl: probe,
                        fetchPlaylistDefinition: fetchDef,
                    },
                },
                { provide: Store, useValue: { dispatch } },
                {
                    provide: SettingsStore,
                    useValue: {
                        showFrenchContentOnly: signal(true),
                        updateSettings,
                        getSettings: () => ({}),
                    },
                },
                {
                    provide: StalkerPortalsShownService,
                    useValue: { shown: stalkerShown },
                },
                {
                    provide: M3uPlaylistsShownService,
                    useValue: { shown: m3uShown },
                },
            ],
        });
        fixture = TestBed.createComponent(WelcomeAccountComponent);
        emitted = [];
        fixture.componentInstance.addPlaylistClicked.subscribe((kind) =>
            emitted.push(kind)
        );
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        jest.useRealTimers();
    });

    // (1)
    it('sends nothing while the server address is empty', async () => {
        type('welcome-username', 'u');
        type('welcome-password', 'p');
        await advance(5000);
        expect(ipc).not.toHaveBeenCalled();
    });

    // (2)
    it('probes the address alone, 600 ms after its last key', async () => {
        type('welcome-server', 'http://demo.example:8080');
        await advance(599);
        expect(ipc).not.toHaveBeenCalled();
        await advance(1);
        expect(ipc).toHaveBeenCalledTimes(1);
        expect(ipc.mock.calls[0][1]).toEqual(
            expect.objectContaining({
                url: 'http://demo.example:8080',
                connectionTest: true,
            })
        );
        expect(ipc.mock.calls[0][1].params?.username).toBeUndefined();
        expect(check('server')).toBe('ok');
        expect(text('welcome-check-server')).toContain('ms');
    });

    it('waits for the last key in the address before probing', async () => {
        type('welcome-server', 'http://demo.example:80');
        await advance(500);
        type('welcome-server', 'http://demo.example:8080');
        await advance(500);
        expect(ipc).not.toHaveBeenCalled();
        await advance(100);
        expect(ipc).toHaveBeenCalledTimes(1);
    });

    // (3)
    it('says the server does not answer when nothing answers', async () => {
        xtreamReply = () =>
            Promise.resolve({
                connectionFailure: { kind: 'connection' },
            });
        type('welcome-server', 'http://demo.example:8080');
        await advance(600);
        expect(check('server')).toBe('fail');
        expect(check('access')).toBe('todo');
        expect(text('welcome-error')).toContain('WELCOME.ACCOUNT.ERROR_SERVER');
    });

    // (4)
    it('marks the credentials refused when the server says auth 0', async () => {
        xtreamReply = () =>
            Promise.resolve({ payload: { user_info: { auth: 0 } } });
        fillAccount();
        await advance(600);
        expect(
            ipc.mock.calls.some(
                ([kind, payload]) =>
                    kind === 'XTREAM_REQUEST' &&
                    payload.params?.username === 'u'
            )
        ).toBe(true);
        expect(check('server')).toBe('ok');
        expect(check('access')).toBe('fail');
        expect(check('subscription')).toBe('todo');
        expect(text('welcome-error')).toContain(
            'WELCOME.ACCOUNT.ERROR_CREDENTIALS'
        );
        expect(el('welcome-username')?.classList.contains('is-error')).toBe(
            true
        );
        expect(el('welcome-password')?.classList.contains('is-error')).toBe(
            true
        );
    });

    // (5)
    it('shows the end date and the connections of an accepted account', async () => {
        xtreamReply = () => Promise.resolve(ACTIVE);
        fillAccount();
        await advance(600);
        expect(check('access')).toBe('ok');
        expect(check('subscription')).toBe('ok');
        expect(text('welcome-check-subscription')).toMatch(/2027/);
        expect(text('welcome-check-subscription')).toMatch(/2/);
        expect(el('welcome-error')).toBeNull();
        expect(el('welcome-username')?.classList.contains('is-error')).toBe(
            false
        );

        // Accepted past its date: it can be added, and the date is told.
        xtreamReply = () =>
            Promise.resolve({
                payload: {
                    user_info: {
                        auth: 1,
                        status: 'Active',
                        exp_date: '1577836800',
                    },
                },
            });
        type('welcome-password', 'q');
        await advance(600);
        expect(check('subscription')).toBe('ok');
        expect(text('welcome-check-subscription')).toMatch(
            /ACTIVE_PAST[\s\S]*2020/
        );
        expect(el('welcome-error')).toBeNull();
    });

    // (6)
    it('drops an answer that comes after a key, and never sends two tests at once', async () => {
        let release: (value: unknown) => void = () => undefined;
        xtreamReply = () =>
            new Promise((resolve) => {
                release = resolve;
            });
        fillAccount();
        await advance(600);
        // The first test: the host's guard reset, then its request, pending.
        expect(ipc).toHaveBeenCalledTimes(2);
        type('welcome-password', 'p2');
        release(ACTIVE);
        await advance(0);
        expect(check('access')).not.toBe('ok');
        xtreamReply = () => Promise.resolve(ACTIVE);
        await advance(600);
        // Each access test is 2 calls (CONNECTIVITY_GUARD_RESET, then
        // XTREAM_REQUEST get_account_info, answered at once): 2 + 2.
        expect(ipc).toHaveBeenCalledTimes(4);
        expect(ipc.mock.calls[3][1].params.password).toBe('p2');
        expect(check('access')).toBe('ok');
    });

    it('lets a test in flight settle before the next one starts', async () => {
        let release: (value: unknown) => void = () => undefined;
        xtreamReply = () =>
            new Promise((resolve) => {
                release = resolve;
            });
        fillAccount();
        await advance(600);
        type('welcome-password', 'p2');
        await advance(600);
        expect(ipc).toHaveBeenCalledTimes(2);
        release({ payload: { user_info: { auth: 0 } } });
        await advance(0);
        expect(ipc).toHaveBeenCalledTimes(4);
    });

    // (7)
    it('adds the account as the Xtream import does, named after its host', () => {
        const connect = () => el('welcome-connect') as HTMLButtonElement;
        expect(connect().disabled).toBe(true);
        fillAccount();
        expect(connect().disabled).toBe(false);
        click('welcome-connect');
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.addPlaylist({
                playlist: expect.objectContaining({
                    serverUrl: 'http://demo.example:8080',
                    username: 'u',
                    password: 'p',
                    title: 'demo.example',
                }),
                landing: 'dashboard',
            })
        );
    });

    it('keeps the name typed', () => {
        fillAccount();
        type('welcome-name', 'Mon abonnement');
        click('welcome-connect');
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.addPlaylist({
                playlist: expect.objectContaining({ title: 'Mon abonnement' }),
                landing: 'dashboard',
            })
        );
    });

    it('cannot add while the access test runs', async () => {
        xtreamReply = () => new Promise(() => undefined);
        fillAccount();
        await advance(600);
        expect((el('welcome-connect') as HTMLButtonElement).disabled).toBe(
            true
        );
    });

    // (8)
    it('adds a backup address of the same provider', () => {
        fillAccount();
        click('welcome-backup-add');
        type('welcome-backup-server', 'http://b.example:8080');
        click('welcome-connect');
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.addPlaylist({
                playlist: expect.objectContaining({
                    backupServerUrls: ['http://b.example:8080'],
                }),
                landing: 'dashboard',
            })
        );
    });

    // (9)
    it('switches between the two forms, each keeping its fields', async () => {
        expect(el('welcome-kind-xtream')?.getAttribute('aria-pressed')).toBe(
            'true'
        );
        type('welcome-server', 'http://demo.example:8080');
        click('welcome-kind-m3u');
        expect(el('welcome-kind-m3u')?.getAttribute('aria-pressed')).toBe(
            'true'
        );
        expect(el('welcome-m3u-url')).not.toBeNull();
        expect(el('welcome-server')).toBeNull();
        expect(emitted).toEqual([]);
        // The other card's probe was waiting: it never leaves.
        await advance(5000);
        expect(ipc).not.toHaveBeenCalled();
        click('welcome-m3u-file');
        expect(emitted).toEqual(['file']);
        click('welcome-stalker');
        expect(emitted).toEqual(['file', 'stalker']);
        click('welcome-kind-xtream');
        expect(input('welcome-server').value).toBe('http://demo.example:8080');
    });

    // 3R-AJOUTER-COMPTE-NOTRE-ECRAN-F5: the same screen in the box of
    // « Comptes », which brings its own title and closes on `accountAdded`.
    it('leaves the title to the box that carries it', () => {
        const title = () =>
            fixture.nativeElement.querySelector('.welcome-account__title');
        expect(title()).not.toBeNull();
        fixture.componentRef.setInput('inDialog', true);
        fixture.detectChanges();
        expect(title()).toBeNull();
        expect(
            fixture.nativeElement.classList.contains('welcome-account--dialog')
        ).toBe(true);
        expect(el('welcome-server')).not.toBeNull();
    });

    it('says the account is added once it is sent, never before', () => {
        const order: string[] = [];
        dispatch.mockImplementation(() => order.push('sent'));
        fixture.componentInstance.accountAdded.subscribe(() =>
            order.push('added')
        );
        fixture.componentInstance.connectXtream();
        expect(order).toEqual([]);
        fillAccount();
        click('welcome-connect');
        expect(order).toEqual(['sent', 'added']);
    });

    // C546 D: « Portails Stalker » off, and no portal yet — no Stalker link.
    it('offers Stalker only while « Portails Stalker » shows it', () => {
        expect(el('welcome-stalker')).not.toBeNull();

        stalkerShown.set(false);
        fixture.detectChanges();
        expect(el('welcome-stalker')).toBeNull();
        expect(el('welcome-kind-m3u')).not.toBeNull();

        stalkerShown.set(true);
        fixture.detectChanges();
        click('welcome-stalker');
        expect(emitted).toEqual(['stalker']);
    });

    // #3309: « Playlists M3U » off, and no playlist yet — an account is the
    // one kind there is: nothing to choose, its form alone.
    it('offers the two kinds only while « Playlists M3U » shows M3U', () => {
        m3uShown.set(false);
        fixture.detectChanges();
        expect(el('welcome-kind-m3u')).toBeNull();
        expect(el('welcome-kind-xtream')).toBeNull();
        expect(el('welcome-server')).not.toBeNull();
        expect(el('welcome-stalker')).not.toBeNull();

        m3uShown.set(true);
        fixture.detectChanges();
        click('welcome-kind-m3u');
        expect(el('welcome-m3u-url')).not.toBeNull();
    });

    // (10)
    it('shows only French by default, and the box turns it off', () => {
        const box = input('welcome-french-only');
        expect(box.checked).toBe(true);
        box.click();
        expect(updateSettings).toHaveBeenCalledWith(
            expect.objectContaining({ showFrenchContentOnly: false })
        );
    });

    // (11)
    it('says where the credentials go', () => {
        expect(text('welcome-lock')).toContain('WELCOME.ACCOUNT.LOCK');
    });

    // (12)
    it('leaves nothing behind once destroyed', async () => {
        xtreamReply = () => new Promise(() => undefined);
        fillAccount();
        await advance(600);
        type('welcome-password', 'p2');
        const ipcCalls = ipc.mock.calls.length;
        const probeCalls = probe.mock.calls.length;
        expect(() => fixture.destroy()).not.toThrow();
        await jest.advanceTimersByTimeAsync(5000);
        expect(ipc).toHaveBeenCalledTimes(ipcCalls);
        expect(probe).toHaveBeenCalledTimes(probeCalls);
        expect(dispatch).not.toHaveBeenCalled();
    });

    describe('M3U', () => {
        const LIST = 'http://list.example/tv.m3u';

        beforeEach(() => click('welcome-kind-m3u'));

        // (19)
        it('checks the first bytes of the list, 600 ms after its last key', async () => {
            probe.mockResolvedValue({ ms: 42, status: 200, isM3u: true });
            type('welcome-m3u-url', LIST);
            await advance(599);
            expect(probe).not.toHaveBeenCalled();
            await advance(1);
            expect(probe).toHaveBeenCalledTimes(1);
            expect(probe.mock.calls[0][0]).toBe(LIST);
            expect(check('list')).toBe('ok');
            expect(text('welcome-check-list')).toContain('42');
            expect(check('m3u')).toBe('ok');
            expect(fetchDef).not.toHaveBeenCalled();
        });

        // (20)
        it.each([
            [
                'a page that is not a list',
                { ms: 40, status: 200, isM3u: false },
                'ok',
                'fail',
            ],
            ['a refusal', { status: 403 }, 'ok', 'fail'],
            ['no answer', 'reject', 'fail', 'todo'],
            ['no check here (PWA)', null, 'todo', 'todo'],
        ])('reads %s', async (_name, reply, list, m3u) => {
            if (reply === 'reject')
                probe.mockRejectedValue(new Error('offline'));
            else probe.mockResolvedValue(reply);
            type('welcome-m3u-url', LIST);
            await advance(600);
            expect(check('list')).toBe(list);
            expect(check('m3u')).toBe(m3u);
            if (reply && reply !== 'reject') {
                expect(el('welcome-error')).not.toBeNull();
            }
            if (reply && typeof reply === 'object' && reply.status === 403) {
                expect(text('welcome-check-m3u')).toContain('403');
            }
        });

        it('drops a list answer that comes after a key', async () => {
            let release: (value: unknown) => void = () => undefined;
            probe.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        release = resolve;
                    })
            );
            type('welcome-m3u-url', LIST);
            await advance(600);
            type('welcome-m3u-url', 'http://list.example/other.m3u');
            release({ ms: 1, status: 200, isM3u: true });
            await advance(0);
            expect(check('list')).not.toBe('ok');
        });

        // The 1's false error F2 (welcome-m3u-checks.ts:70, the reset on a
        // new address removed) stayed green without it.
        it('checks a changed address again, the old answer gone at once', async () => {
            const OTHER = 'http://list.example/other.m3u';
            probe.mockResolvedValue({ ms: 42, status: 200, isM3u: true });
            type('welcome-m3u-url', LIST);
            await advance(600);
            expect(check('m3u')).toBe('ok');
            probe.mockResolvedValue({ ms: 40, status: 200, isM3u: false });
            type('welcome-m3u-url', OTHER);
            // It was about the other address: never shown for this one.
            expect(check('m3u')).not.toBe('ok');
            await advance(600);
            expect(probe).toHaveBeenCalledTimes(2);
            expect(probe.mock.calls[1][0]).toBe(OTHER);
            expect(check('m3u')).toBe('fail');
        });

        // (21)
        it('adds the list as the URL import does, with the name typed', async () => {
            let deliver: (playlist: Playlist) => void = () => undefined;
            fetchDef.mockImplementation(
                () =>
                    new Promise<Playlist>((resolve) => {
                        deliver = resolve;
                    })
            );
            type('welcome-m3u-url', LIST);
            type('welcome-m3u-name', 'Ma liste');
            click('welcome-m3u-connect');
            expect(fetchDef).toHaveBeenCalledWith(LIST, undefined);
            expect(check('channels')).toBe('pending');
            expect(text('welcome-m3u-connect')).toContain(
                'WELCOME.ACCOUNT.ADDING'
            );
            deliver({
                _id: 'tv',
                title: 'tv',
                items: [],
            } as unknown as Playlist);
            await advance(0);
            expect(dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: PlaylistActions.handleAddingPlaylistByUrl.type,
                    playlist: expect.objectContaining({ title: 'Ma liste' }),
                    landing: 'dashboard',
                })
            );
        });

        it('says the list is added once it is sent', async () => {
            const added = jest.fn();
            fixture.componentInstance.accountAdded.subscribe(added);
            let deliver: (playlist: Playlist) => void = () => undefined;
            fetchDef.mockImplementation(
                () =>
                    new Promise<Playlist>((resolve) => {
                        deliver = resolve;
                    })
            );
            type('welcome-m3u-url', LIST);
            click('welcome-m3u-connect');
            await advance(0);
            expect(added).not.toHaveBeenCalled();
            deliver({
                _id: 'tv',
                title: 'tv',
                items: [],
            } as unknown as Playlist);
            await advance(0);
            expect(dispatch).toHaveBeenCalledTimes(1);
            expect(added).toHaveBeenCalledTimes(1);
        });

        it('says why the list was not added', async () => {
            const added = jest.fn();
            fixture.componentInstance.accountAdded.subscribe(added);
            fetchDef.mockRejectedValue({ status: 404 });
            type('welcome-m3u-url', LIST);
            click('welcome-m3u-connect');
            await advance(0);
            expect(check('channels')).toBe('fail');
            expect(text('welcome-error')).toContain(
                'HOME.URL_UPLOAD.ERROR_404'
            );
            expect(dispatch).not.toHaveBeenCalled();
            expect(added).not.toHaveBeenCalled();
        });

        // (22)
        it('turns the get.php address of an Xtream account into that account', () => {
            type(
                'welcome-m3u-url',
                'http://demo.example:8080/get.php?username=u&password=p&type=m3u_plus'
            );
            const hint = el('welcome-xtream-hint');
            expect(hint).not.toBeNull();
            (hint?.querySelector('button') as HTMLButtonElement).click();
            fixture.detectChanges();
            expect(
                el('welcome-kind-xtream')?.getAttribute('aria-pressed')
            ).toBe('true');
            expect(input('welcome-server').value).toBe(
                'http://demo.example:8080'
            );
            expect(input('welcome-username').value).toBe('u');
            expect(input('welcome-password').value).toBe('p');
        });
    });
});
