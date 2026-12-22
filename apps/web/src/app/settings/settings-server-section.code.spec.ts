import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SOURCE_SYNC_CAPABILITY } from '@iptvnator/shared/interfaces';
import { SourceSyncService } from '@iptvnator/services/source-sync';
import { SettingsServerSectionComponent } from './settings-server-section.component';

/** The no-break space a phone keyboard or a copy of « 123 456 » can give. */
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

// 3R-TEL-CODE6 — the code of the PC typed on the phone (Hugo, 1 Dec 2026:
// 14:57 « quand je mets l'adresse IP, il me met direct sur la page à
// jetons » ; 14:59 « un code à 6 chiffres, c'est bon »).
describe('the code field of the server page', () => {
    const win = window as { electron?: unknown };
    const originalElectron = win.electron;
    const originalFetch = globalThis.fetch;
    const sync = {
        connection: {
            apiUrl: 'http://192.168.40.5:4334/api',
            instanceId: 'pc',
        } as { apiUrl: string; instanceId: string } | null,
        state: signal('locked'),
        stateKey: signal('SOURCE_SYNC.STATE_locked'),
        errorKey: signal<string | null>('SOURCE_SYNC.LOCKED'),
        lastSync: signal<number | null>(null),
        refresh: jest.fn(),
    };

    beforeEach(async () => {
        jest.clearAllMocks();
        sync.state.set('locked');
        // The phone: the page the PC serves, no Electron bridge.
        delete win.electron;
        // No real network from the page's other sections.
        globalThis.fetch = jest.fn().mockRejectedValue(new Error('offline'));
        await TestBed.configureTestingModule({
            imports: [
                SettingsServerSectionComponent,
                TranslateModule.forRoot(),
            ],
            providers: [{ provide: SourceSyncService, useValue: sync }],
        }).compileComponents();
    });

    afterEach(() => {
        win.electron = originalElectron;
        globalThis.fetch = originalFetch;
        localStorage.clear();
        TestBed.resetTestingModule();
    });

    /** The page opened on the phone. */
    const open = () => {
        const fixture = TestBed.createComponent(SettingsServerSectionComponent);
        fixture.detectChanges();
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        const field = root.querySelector<HTMLInputElement>(
            '[data-test-id="source-server-token"]'
        );
        return { fixture, root, field };
    };

    it.each([
        ['123 456', '123456'],
        [` 123${NO_BREAK_SPACE}456 `, '123456'],
        ['123456', '123456'],
        ['a1b2c3d4e5f6a7b8c9d0', 'a1b2c3d4e5f6a7b8c9d0'],
        ['12 34 56 7', '12 34 56 7'],
    ])('sends the code typed %p as %p', async (typed, sent) => {
        const { fixture } = open();
        const page = fixture.componentInstance;
        const asked = jest.fn(async (url: string, _init?: RequestInit) => ({
            ok: true,
            status: 200,
            json: async () =>
                url.endsWith('/v1/instance')
                    ? {
                          service: 'iptvnator',
                          apiVersion: 1,
                          storage: 'server',
                          instanceId: 'pc',
                          capabilities: [SOURCE_SYNC_CAPABILITY],
                      }
                    : [],
        }));
        globalThis.fetch = asked as unknown as typeof fetch;
        page.urlControl.setValue('http://192.168.40.5:4334');
        page.token = typed;
        await page.connect();
        const codes = asked.mock.calls
            .filter(([url]) => url.endsWith('/v1/sources'))
            .map(([, init]) => new Headers(init?.headers).get('Authorization'));
        expect(codes).toEqual([`Bearer ${sent}`]);
        expect(page.token).toBe('');
    });

    // C531 (Hugo, 16 Dec 2026: « Jeton d'accès requis » → « Remplacer par la
    // case du code »): the field is the access code the PC shows.
    it('calls the field the access code', () => {
        const label = (root: HTMLElement) =>
            root
                .querySelector('[data-test-id="source-server-token"]')
                ?.closest('mat-form-field')
                ?.querySelector('mat-label')
                ?.textContent?.trim();
        expect(label(open().root)).toBe('SOURCE_SYNC.TOKEN_PHONE');
    });

    it('takes the field at once on a phone its server refuses, with a hint for the phone', () => {
        const { field, root } = open();
        expect(field).not.toBeNull();
        expect(document.activeElement).toBe(field);
        expect(root.textContent).toContain('SOURCE_SYNC.TOKEN_HINT_PHONE');
    });

    it('leaves the field to a phone its server accepts, and takes it if refused later', () => {
        sync.state.set('connected');
        const { fixture, field } = open();
        expect(field).not.toBeNull();
        expect(document.activeElement).not.toBe(field);

        sync.state.set('locked');
        fixture.detectChanges();
        expect(document.activeElement).toBe(field);

        // Taken once: given back by a tap elsewhere, it is not taken again.
        field?.blur();
        sync.state.set('offline');
        fixture.detectChanges();
        sync.state.set('locked');
        fixture.detectChanges();
        expect(document.activeElement).not.toBe(field);
    });

    it('never takes the field from something being typed', () => {
        const typing = document.createElement('input');
        document.body.appendChild(typing);
        typing.focus();
        try {
            const { field } = open();
            expect(field).not.toBeNull();
            expect(document.activeElement).toBe(typing);
        } finally {
            typing.remove();
        }
    });
});
