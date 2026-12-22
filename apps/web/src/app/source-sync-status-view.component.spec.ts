import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { SourceSyncService } from '@iptvnator/services/source-sync';
import { SourceSyncStatusViewComponent } from './source-sync-status-view.component';

describe(SourceSyncStatusViewComponent.name, () => {
    const setup = async (hasCachedLibrary: boolean) => {
        const sync = {
            connection: { apiUrl: 'https://nas.test/api', instanceId: 'nas' },
            hasCachedLibrary,
            state: signal('offline'),
            stateKey: signal('SOURCE_SYNC.STATE_offline'),
            errorKey: signal('SOURCE_SYNC.OFFLINE'),
            refresh: jest.fn(),
        };
        await TestBed.configureTestingModule({
            imports: [SourceSyncStatusViewComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                { provide: SourceSyncService, useValue: sync },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(SourceSyncStatusViewComponent);
        const root = fixture.nativeElement as HTMLElement;
        fixture.detectChanges();
        return { fixture, root, sync };
    };

    it('keeps a dismissed outage hidden across retries but shows a new recovery problem', async () => {
        const { fixture, root, sync } = await setup(true);
        root.querySelector<HTMLButtonElement>('button[aria-label]')?.click();
        fixture.detectChanges();
        expect(sync.refresh).not.toHaveBeenCalled();
        expect(root.querySelector('section')).toBeNull();

        sync.state.set('connected');
        fixture.detectChanges();
        sync.state.set('offline');
        fixture.detectChanges();
        expect(root.querySelector('section')).toBeNull();

        sync.errorKey.set('SOURCE_SYNC.INSTANCE_CHANGED');
        fixture.detectChanges();
        expect(root.textContent).toContain('SOURCE_SYNC.INSTANCE_CHANGED');
        expect(root.querySelector('button[aria-label]')).toBeNull();

        sync.errorKey.set('SOURCE_SYNC.LOCKED');
        sync.state.set('locked');
        fixture.detectChanges();
        expect(root.querySelector('input')).toBeNull();
        expect(
            root.querySelector('a.server-status__primary')?.textContent
        ).toContain('SOURCE_SYNC.OPEN_SETTINGS');
        expect(root.querySelector('a')?.getAttribute('href')).toBe(
            '/workspace/settings/server'
        );
        expect(root.querySelector('button')).toBeNull();
    });

    // Hugo, 1 Dec. 2026 at 13:18: the phone asked him to type a token; it
    // must say to scan the PC's QR, and the desktop keeps its own text.
    it('tells a refused phone to scan the PC’s QR, and the desktop to enter a token', async () => {
        const { fixture, root, sync } = await setup(true);
        sync.errorKey.set('SOURCE_SYNC.LOCKED');
        sync.state.set('locked');
        fixture.detectChanges();
        const message = () =>
            root.querySelector('.server-status__message')?.textContent?.trim();
        expect(message()).toBe('SOURCE_SYNC.LOCKED_SCAN_QR');

        const win = window as { electron?: unknown };
        win.electron = {};
        try {
            sync.state.set('offline');
            fixture.detectChanges();
            sync.state.set('locked');
            fixture.detectChanges();
            expect(message()).toBe('SOURCE_SYNC.LOCKED');
        } finally {
            delete win.electron;
        }
    });

    // 3R-TEL-AVIS-HAUT-SERVEUR-MOT-F5: the phone the PC serves says « Ton PC »
    // at the top, as its toast below does; a page the PC does not serve (the
    // dev server) and the desktop keep « Serveur indisponible ».
    describe('an outage of the server', () => {
        const win = window as { electron?: unknown };
        const message = (root: HTMLElement) =>
            root.querySelector('.server-status__message')?.textContent?.trim();
        afterEach(() => {
            delete window.__IPTVNATOR_CONFIG__;
            delete win.electron;
        });

        it('says the PC on a page it serves, saved sources kept', async () => {
            window.__IPTVNATOR_CONFIG__ = {
                BACKEND_URL: '/api',
                SERVED_BY_PC: true,
            };
            const { root } = await setup(true);
            expect(message(root)).toBe('SOURCE_SYNC.CACHED_OFFLINE_PC');
        });

        it('says the PC on a page it serves, nothing saved yet', async () => {
            window.__IPTVNATOR_CONFIG__ = {
                BACKEND_URL: '/api',
                SERVED_BY_PC: true,
            };
            const { fixture, root, sync } = await setup(false);
            expect(message(root)).toBe('SOURCE_SYNC.OFFLINE_PC');

            sync.errorKey.set('SOURCE_SYNC.REQUEST_FAILED');
            fixture.detectChanges();
            expect(message(root)).toBe('SOURCE_SYNC.REQUEST_FAILED');
        });

        it('keeps the server for a page the PC does not serve', async () => {
            window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: '/api' };
            const { root } = await setup(true);
            expect(message(root)).toBe('SOURCE_SYNC.CACHED_OFFLINE');
        });

        it('keeps the server on the desktop', async () => {
            window.__IPTVNATOR_CONFIG__ = {
                BACKEND_URL: '/api',
                SERVED_BY_PC: true,
            };
            win.electron = {};
            const { root } = await setup(false);
            expect(message(root)).toBe('SOURCE_SYNC.OFFLINE');
        });
    });

    it('disables retry while the first inventory is connecting', async () => {
        const { fixture, root, sync } = await setup(false);
        sync.state.set('connecting');
        fixture.detectChanges();

        const retry = root.querySelector<HTMLButtonElement>('button');
        expect(retry?.disabled).toBe(true);
        expect(root.querySelector('a')).not.toBeNull();
    });

    it('keeps recovery available when the first inventory has not loaded', async () => {
        const { root } = await setup(false);
        expect(root.querySelector('a')).not.toBeNull();
        expect(root.querySelector('button[aria-label]')).toBeNull();
        expect(root.querySelector('input')).toBeNull();
        expect(root.textContent).toContain('SOURCE_SYNC.RETRY_CONNECTION');
        expect(root.textContent).not.toContain('SOURCE_SYNC.OPEN_SETTINGS');
    });

    it('reports a failed retry and lets the user retry again', async () => {
        const { fixture, root, sync } = await setup(false);
        sync.refresh.mockRejectedValueOnce(new Error('Network unavailable'));
        root.querySelector('button')?.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(sync.refresh).toHaveBeenCalledTimes(1);
        expect(root.textContent).toContain('SOURCE_SYNC.REQUEST_FAILED');
        expect(root.querySelector('input')).toBeNull();
        expect(root.querySelector('button')?.disabled).toBe(false);
    });
});

@Component({ template: '' })
class BlankPage {}

// 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:57: « quand je mets l'adresse IP, il
// me met direct sur la page à jetons »).
describe('a phone its server refuses at the first answer', () => {
    const codeField = '/workspace/settings/server';

    async function openAt(url: string) {
        const sync = {
            connection: {
                apiUrl: 'http://192.168.40.5:4334/api',
                instanceId: 'pc',
            },
            hasCachedLibrary: false,
            state: signal('connecting'),
            stateKey: signal('SOURCE_SYNC.STATE_connecting'),
            errorKey: signal<string | null>(null),
            refresh: jest.fn(),
        };
        await TestBed.configureTestingModule({
            imports: [SourceSyncStatusViewComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([
                    { path: 'workspace/movies', component: BlankPage },
                    { path: 'workspace/settings/server', component: BlankPage },
                ]),
                { provide: SourceSyncService, useValue: sync },
            ],
        }).compileComponents();
        const router = TestBed.inject(Router);
        await router.navigateByUrl(url);
        const navigate = jest.spyOn(router, 'navigateByUrl');
        const fixture = TestBed.createComponent(SourceSyncStatusViewComponent);
        fixture.detectChanges();
        /** The server answers: the state settles, the page follows. */
        const answer = async (state: string) => {
            sync.state.set(state);
            fixture.detectChanges();
            TestBed.tick();
            await Promise.all(navigate.mock.results.map(({ value }) => value));
        };
        return { router, navigate, answer };
    }

    it('goes straight to the code field, once per page load', async () => {
        const { router, navigate, answer } = await openAt('/workspace/movies');
        expect(navigate).not.toHaveBeenCalled();
        await answer('locked');
        expect(navigate.mock.calls).toEqual([[codeField]]);
        expect(router.url).toBe(codeField);

        // Back on another page, refused again: it stays there (no loop).
        await router.navigateByUrl('/workspace/movies');
        await answer('offline');
        await answer('locked');
        expect(navigate).toHaveBeenCalledTimes(2);
        expect(router.url).toBe('/workspace/movies');
    });

    it('never moves the desktop app', async () => {
        const win = window as { electron?: unknown };
        win.electron = {};
        try {
            const { router, navigate, answer } =
                await openAt('/workspace/movies');
            await answer('locked');
            expect(navigate).not.toHaveBeenCalled();
            expect(router.url).toBe('/workspace/movies');
        } finally {
            delete win.electron;
        }
    });

    it('does not move a page already on the code field', async () => {
        const { router, navigate, answer } = await openAt(codeField);
        await answer('locked');
        expect(navigate).not.toHaveBeenCalled();
        expect(router.url).toBe(codeField);
    });

    it('does not move for another first answer, nor for a later refusal', async () => {
        for (const first of ['connected', 'offline', 'conflict']) {
            TestBed.resetTestingModule();
            const { router, navigate, answer } =
                await openAt('/workspace/movies');
            await answer(first);
            // A refusal later (the film playing): the banner's link only.
            await answer('locked');
            expect(navigate).not.toHaveBeenCalled();
            expect(router.url).toBe('/workspace/movies');
        }
    });
});
