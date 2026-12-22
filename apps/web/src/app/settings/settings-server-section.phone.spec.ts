import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    DialogService,
    type ConfirmDialogData,
} from '@iptvnator/ui/components';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import {
    SourceSyncService,
    readSavedBrowserSourceConnection,
    saveBrowserSourceConnection,
} from '@iptvnator/services/source-sync';
import { SettingsServerSectionComponent } from './settings-server-section.component';

/**
 * « Connexion au PC » on a phone held upright and linked (the phone's
 * mock-up, notes/maquettes-appareils/maquettes/reglages.html:165-177; C474 A):
 * « Ton PC », one box — its state, the PC's address and the last sync, then
 * « Vérifier » and « Importer » —, then « Chercher un autre PC » (the form,
 * folded until then) and « Oublier ce PC » (a question, then disconnect and
 * forget at once). Not linked, and on the PC: the form, as before.
 */
describe('source server settings on a phone held upright', () => {
    let fixture: ComponentFixture<SettingsServerSectionComponent>;
    let phone = true;
    const hadMatchMedia = Object.prototype.hasOwnProperty.call(
        globalThis,
        'matchMedia'
    );
    const originalMatchMedia = globalThis.matchMedia;
    const originalElectron = window.electron;
    const linked = {
        apiUrl: 'http://192.168.1.20:4333/api',
        instanceId: 'pc',
    };
    const sync = {
        connection: linked as typeof linked | null,
        state: signal('connected'),
        stateKey: signal('SOURCE_SYNC.STATE_connected'),
        errorKey: signal<string | null>(null),
        lastSync: signal<number | null>(null),
        refresh: jest.fn().mockResolvedValue(undefined),
    };
    let confirmations: ConfirmDialogData[];

    beforeEach(() => {
        phone = true;
        confirmations = [];
        localStorage.clear();
        sessionStorage.clear();
        sync.connection = linked;
        sync.state.set('connected');
        sync.stateKey.set('SOURCE_SYNC.STATE_connected');
        sync.errorKey.set(null);
        sync.lastSync.set(null);
        sync.refresh.mockClear();
        // The phone is the page the PC serves: no Electron bridge to use.
        window.electron = {} as typeof window.electron;
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            writable: true,
            value: (query: string) =>
                ({
                    matches: phone && query === TOUCH_PHONE_MEDIA,
                    media: query,
                    addEventListener: () => undefined,
                    removeEventListener: () => undefined,
                }) as unknown as MediaQueryList,
        });
        TestBed.configureTestingModule({
            imports: [
                SettingsServerSectionComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: SourceSyncService, useValue: sync },
                {
                    provide: DialogService,
                    useValue: {
                        openConfirmDialog: async (data: ConfirmDialogData) => {
                            confirmations.push(data);
                        },
                    } satisfies Pick<DialogService, 'openConfirmDialog'>,
                },
            ],
        });
    });

    afterEach(() => {
        fixture?.destroy();
        TestBed.resetTestingModule();
        window.electron = originalElectron;
        if (hadMatchMedia) {
            Object.defineProperty(globalThis, 'matchMedia', {
                configurable: true,
                writable: true,
                value: originalMatchMedia,
            });
        } else {
            delete (globalThis as Partial<typeof globalThis>).matchMedia;
        }
        localStorage.clear();
        sessionStorage.clear();
    });

    function render(): HTMLElement {
        fixture = TestBed.createComponent(SettingsServerSectionComponent);
        fixture.detectChanges();
        return fixture.nativeElement;
    }
    const q = (host: HTMLElement, id: string) =>
        host.querySelectorAll<HTMLElement>(`[data-test-id="${id}"]`);
    const text = (host: HTMLElement, id: string) =>
        q(host, id)[0]?.textContent?.replace(/\s+/g, ' ').trim();
    /** Every pending promise settled: one turn of the event loop. */
    const settled = () => new Promise<void>((done) => setTimeout(done, 0));

    it('linked: « Ton PC », its state, address — the form folded away', () => {
        const host = render();

        expect(q(host, 'server-phone')).toHaveLength(1);
        expect(
            host.querySelector('.server-phone__title')?.textContent
        ).toContain('SOURCE_SYNC.PHONE_YOUR_PC');
        expect(text(host, 'source-server-state')).toBe(
            'SOURCE_SYNC.PHONE_LINKED'
        );
        // No sync yet: the PC's address as its mock-up names it (no port),
        // no « · à jour ».
        expect(text(host, 'server-phone-host')).toBe('192.168.1.20');
        const dot = q(host, 'server-phone-dot')[0];
        expect(dot.classList).toContain('server-phone__dot--ok');
        expect(dot.classList).not.toContain('server-phone__dot--error');
        // One « Vérifier », one « Importer » (the form's own are folded).
        expect(q(host, 'source-server-refresh')).toHaveLength(1);
        expect(q(host, 'source-server-import')).toHaveLength(1);
        expect(q(host, 'source-server-url')).toHaveLength(0);
        expect(host.querySelector('.server-header')).toBeNull();
        expect(
            host
                .querySelector('[data-setting-id="source-server"]')
                ?.classList.contains('server-fields--bare')
        ).toBe(true);
        // Nothing to say: the form's section out of the page's column, its
        // live message still there for a screen reader.
        expect(host.querySelector('#server')?.classList).toContain(
            'visually-hidden'
        );
        expect(q(host, 'source-server-message')).toHaveLength(1);
    });

    it('the form’s section comes back with a message or the import’s preview', async () => {
        sync.refresh.mockRejectedValueOnce(new Error('SOURCE_SYNC.OFFLINE'));
        const host = render();
        const section = () => host.querySelector('#server')?.classList;
        q(host, 'source-server-refresh')[0].click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(text(host, 'source-server-message')).toBe('SOURCE_SYNC.OFFLINE');
        expect(section()).not.toContain('visually-hidden');

        fixture.componentInstance.message.set('');
        fixture.detectChanges();
        expect(section()).toContain('visually-hidden');
        fixture.componentInstance.preview.set([]);
        fixture.detectChanges();
        expect(section()).not.toContain('visually-hidden');
        expect(q(host, 'source-server-import-empty')).toHaveLength(1);
        fixture.componentInstance.preview.set(null);
        fixture.componentInstance.connecting.set(true);
        fixture.detectChanges();
        expect(section()).not.toContain('visually-hidden');

        // The PC keeps its section as it was.
        fixture.destroy();
        phone = false;
        const pc = render();
        expect(pc.querySelector('#server')?.classList).not.toContain(
            'visually-hidden'
        );
    });

    it('« Vérifier » asks the PC again; « Importer » only once linked for real', async () => {
        const host = render();
        q(host, 'source-server-refresh')[0].click();
        await fixture.whenStable();
        expect(sync.refresh).toHaveBeenCalledTimes(1);
        expect(
            (q(host, 'source-server-import')[0] as HTMLButtonElement).disabled
        ).toBe(false);

        sync.state.set('offline');
        fixture.detectChanges();
        expect(
            (q(host, 'source-server-import')[0] as HTMLButtonElement).disabled
        ).toBe(true);
    });

    it('« Chercher un autre PC » unfolds the form; the PC and a phone not linked keep it', () => {
        const host = render();
        q(host, 'server-phone-search')[0].click();
        fixture.detectChanges();
        expect(q(host, 'server-phone')).toHaveLength(0);
        expect(q(host, 'source-server-url')).toHaveLength(1);
        expect(host.querySelector('.server-header')).not.toBeNull();
        fixture.destroy();

        phone = false;
        const pc = render();
        expect(q(pc, 'server-phone')).toHaveLength(0);
        expect(q(pc, 'source-server-url')).toHaveLength(1);
        fixture.destroy();

        phone = true;
        sync.connection = null;
        sync.state.set('local');
        const alone = render();
        expect(q(alone, 'server-phone')).toHaveLength(0);
        expect(q(alone, 'source-server-url')).toHaveLength(1);
    });

    it('a sync of today says its time; an older one its day too', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            SOURCE_SYNC: {
                PHONE_UP_TO_DATE: 'à jour à {{time}}',
                PHONE_UP_TO_DATE_DAY: 'à jour le {{time}}',
            },
        });
        translate.use('fr');
        const today = new Date();
        today.setHours(3, 20, 0, 0);
        sync.lastSync.set(today.getTime());
        const host = render();
        expect(text(host, 'server-phone-host')).toBe(
            '192.168.1.20 · à jour à 03:20'
        );

        const before = new Date(today);
        before.setDate(before.getDate() - 1);
        sync.lastSync.set(before.getTime());
        fixture.detectChanges();
        const line = text(host, 'server-phone-host') ?? '';
        expect(line).toMatch(/^192\.168\.1\.20 · à jour le /);
        expect(line).toContain(String(before.getFullYear()));
        expect(line).toContain('03:20');

        sync.lastSync.set(Number.NaN);
        fixture.detectChanges();
        expect(text(host, 'server-phone-host')).toBe('192.168.1.20');

        // In English, its own way of writing the time.
        translate.setTranslation('en', {
            SOURCE_SYNC: { PHONE_UP_TO_DATE: 'up to date at {{time}}' },
        });
        translate.use('en');
        sync.lastSync.set(today.getTime());
        fixture.detectChanges();
        expect(text(host, 'server-phone-host')).toBe(
            '192.168.1.20 · up to date at 03:20 AM'
        );

        // An address the URL reader refuses: shown as it is; none at all
        // once the connection is gone.
        sync.connection = { apiUrl: 'pc-du-salon', instanceId: 'pc' };
        expect(fixture.componentInstance.pc.host()).toBe('pc-du-salon');
        sync.connection = null;
        expect(fixture.componentInstance.pc.host()).toBe('');
    });

    it('red when the PC is lost, never « Relié »', () => {
        sync.state.set('offline');
        sync.stateKey.set('SOURCE_SYNC.STATE_offline');
        sync.errorKey.set('SOURCE_SYNC.OFFLINE');
        const host = render();
        expect(text(host, 'source-server-state')).toBe('SOURCE_SYNC.OFFLINE');
        const dot = q(host, 'server-phone-dot')[0];
        expect(dot.classList).toContain('server-phone__dot--error');
        expect(dot.classList).not.toContain('server-phone__dot--ok');

        // Red as the PC's badge for a state alone (the code refused): its
        // own words.
        sync.errorKey.set(null);
        sync.state.set('locked');
        sync.stateKey.set('SOURCE_SYNC.STATE_locked');
        fixture.detectChanges();
        expect(text(host, 'source-server-state')).toBe(
            'SOURCE_SYNC.STATE_locked'
        );
        expect(dot.classList).toContain('server-phone__dot--error');

        // On its way: grey.
        sync.state.set('connecting');
        sync.stateKey.set('SOURCE_SYNC.STATE_connecting');
        fixture.detectChanges();
        expect(text(host, 'source-server-state')).toBe(
            'SOURCE_SYNC.STATE_connecting'
        );
        expect(dot.classList).not.toContain('server-phone__dot--ok');
        expect(dot.classList).not.toContain('server-phone__dot--error');
    });

    it('grey while « Vérifier » asks the PC, then its answer', async () => {
        let answer!: () => void;
        sync.refresh.mockReturnValueOnce(
            new Promise<void>((resolve) => (answer = resolve))
        );
        sync.errorKey.set('SOURCE_SYNC.OFFLINE');
        const host = render();
        const dot = q(host, 'server-phone-dot')[0];
        expect(dot.classList).toContain('server-phone__dot--error');

        q(host, 'source-server-refresh')[0].click();
        fixture.detectChanges();
        expect(text(host, 'source-server-state')).toBe(
            'SOURCE_SYNC.STATE_connecting'
        );
        expect(dot.classList).not.toContain('server-phone__dot--error');
        expect(dot.classList).not.toContain('server-phone__dot--ok');

        sync.errorKey.set(null);
        answer();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(text(host, 'source-server-state')).toBe(
            'SOURCE_SYNC.PHONE_LINKED'
        );
        expect(dot.classList).toContain('server-phone__dot--ok');
    });

    it('« Oublier ce PC » asks first; confirmed, it disconnects then forgets, then reloads', () => {
        saveBrowserSourceConnection(linked, 'synthetic-token');
        const host = render();
        const component = fixture.componentInstance;
        const reload = jest.fn();
        component.reloadPage = reload;

        q(host, 'server-phone-forget')[0].click();
        expect(confirmations).toHaveLength(1);
        expect(confirmations[0]).toEqual(
            expect.objectContaining({
                title: 'SOURCE_SYNC.PHONE_FORGET_TITLE',
                message: 'SOURCE_SYNC.PHONE_FORGET_MESSAGE',
                confirmLabel: 'SOURCE_SYNC.PHONE_FORGET',
                tone: 'destructive',
            })
        );
        // Nothing changes before the answer.
        expect(localStorage.getItem('iptvnator:source-server')).not.toBeNull();
        expect(reload).not.toHaveBeenCalled();

        confirmations[0].onConfirm();
        // Disconnected and forgotten at once: no « Se reconnecter » left.
        expect(localStorage.getItem('iptvnator:source-server')).toBeNull();
        expect(localStorage.getItem('iptvnator:source-server-disabled')).toBe(
            '1'
        );
        expect(readSavedBrowserSourceConnection()).toBeNull();
        expect(reload).toHaveBeenCalledTimes(1);
        expect(component.busy()).toBe(false);
    });

    it('« Oublier ce PC » without the Electron bridge at all: the same', () => {
        saveBrowserSourceConnection(linked, 'synthetic-token');
        window.electron = undefined as unknown as typeof window.electron;
        const host = render();
        const reload = jest.fn();
        fixture.componentInstance.reloadPage = reload;
        q(host, 'server-phone-forget')[0].click();
        confirmations[0].onConfirm();
        expect(readSavedBrowserSourceConnection()).toBeNull();
        expect(reload).toHaveBeenCalledTimes(1);
        expect(fixture.componentInstance.message()).toBe('');
    });

    it('« Oublier ce PC » in the desktop app: disconnects, then forgets, busy until done', async () => {
        const calls: string[] = [];
        let disconnected!: () => void;
        window.electron = {
            sourceSyncDisconnect: jest.fn(() => {
                calls.push('disconnect');
                return new Promise<void>((resolve) => (disconnected = resolve));
            }),
            sourceSyncForget: jest.fn(async () => {
                calls.push('forget');
            }),
        } as unknown as typeof window.electron;
        const host = render();
        const component = fixture.componentInstance;
        const reload = jest.fn();
        component.reloadPage = reload;
        q(host, 'server-phone-forget')[0].click();
        confirmations[0].onConfirm();
        expect(calls).toEqual(['disconnect']);
        expect(component.busy()).toBe(true);
        fixture.detectChanges();
        expect(
            (q(host, 'server-phone-forget')[0] as HTMLButtonElement).disabled
        ).toBe(true);

        disconnected();
        await settled();
        expect(calls).toEqual(['disconnect', 'forget']);
        expect(component.busy()).toBe(false);
        expect(component.message()).toBe('');
        // The desktop app follows the disconnection itself: no reload.
        expect(reload).not.toHaveBeenCalled();
    });

    it('« Oublier ce PC » in a desktop app that cannot forget: disconnected all the same, no error', async () => {
        const disconnect = jest.fn(async () => undefined);
        window.electron = {
            sourceSyncDisconnect: disconnect,
        } as unknown as typeof window.electron;
        const host = render();
        q(host, 'server-phone-forget')[0].click();
        confirmations[0].onConfirm();
        await settled();
        expect(disconnect).toHaveBeenCalledTimes(1);
        expect(fixture.componentInstance.message()).toBe('');
        expect(fixture.componentInstance.busy()).toBe(false);
    });

    it('« Oublier ce PC » when the browser refuses its storage: says so, nothing reloads', () => {
        const host = render();
        const reload = jest.fn();
        fixture.componentInstance.reloadPage = reload;
        const refused = jest
            .spyOn(Storage.prototype, 'getItem')
            .mockImplementation(() => {
                throw new Error('denied');
            });
        try {
            q(host, 'server-phone-forget')[0].click();
            confirmations[0].onConfirm();
        } finally {
            refused.mockRestore();
        }
        expect(fixture.componentInstance.message()).toBe(
            'SOURCE_SYNC.REQUEST_FAILED'
        );
        expect(reload).not.toHaveBeenCalled();
        expect(fixture.componentInstance.busy()).toBe(false);
    });

    it('« Oublier ce PC » asks nothing while busy', () => {
        const host = render();
        fixture.componentInstance.busy.set(true);
        fixture.componentInstance.pc.forget();
        fixture.detectChanges();
        expect(confirmations).toHaveLength(0);
        expect(
            (q(host, 'server-phone-forget')[0] as HTMLButtonElement).disabled
        ).toBe(true);
    });
});
