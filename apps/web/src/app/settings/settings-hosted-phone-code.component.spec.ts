import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SourceSyncService } from '@iptvnator/services/source-sync';
import { SettingsHostedPhoneCodeComponent } from './settings-hosted-phone-code.component';
import { SettingsServerSectionComponent } from './settings-server-section.component';

// 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:59: « un code à 6 chiffres, c'est
// bon » ; 15:00 « un code fixe »): the PC shows it without a click.
describe(SettingsHostedPhoneCodeComponent.name, () => {
    const win = window as { electron?: unknown };
    const originalElectron = win.electron;
    let accessCode: jest.Mock;

    beforeEach(async () => {
        accessCode = jest.fn().mockResolvedValue('123456');
        win.electron = { hostedServerAccessCode: accessCode };
        await TestBed.configureTestingModule({
            imports: [
                SettingsHostedPhoneCodeComponent,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
    });

    afterEach(() => {
        win.electron = originalElectron;
        TestBed.resetTestingModule();
    });

    type Fixture = ComponentFixture<SettingsHostedPhoneCodeComponent>;
    /** The server runs or stops; the code read (or not) is on screen. */
    const serverRuns = async (fixture: Fixture, running: boolean) => {
        fixture.componentRef.setInput('running', running);
        fixture.detectChanges();
        await new Promise((resolve) => setTimeout(resolve));
        fixture.detectChanges();
    };
    const open = async (running: boolean) => {
        const fixture = TestBed.createComponent(
            SettingsHostedPhoneCodeComponent
        );
        await serverRuns(fixture, running);
        return fixture;
    };
    const shown = (fixture: Fixture) =>
        (fixture.nativeElement as HTMLElement)
            .querySelector('[data-test-id="hosted-server-phone-code-digits"]')
            ?.textContent?.trim();

    it('shows « 123 456 » as soon as the server runs, read once', async () => {
        const fixture = await open(true);
        expect(shown(fixture)).toBe('123 456');
        const text = (fixture.nativeElement as HTMLElement).textContent;
        expect(text).toContain('HOSTED_SERVER.PHONE_CODE');
        expect(text).toContain('HOSTED_SERVER.PHONE_CODE_HINT');
        expect(accessCode).toHaveBeenCalledTimes(1);

        // The status read again every 3 s: still running, never read again.
        await serverRuns(fixture, true);
        expect(accessCode).toHaveBeenCalledTimes(1);
        expect(shown(fixture)).toBe('123 456');
    });

    it('shows nothing while the server is stopped, and reads it at each start', async () => {
        const fixture = await open(false);
        expect(shown(fixture)).toBeUndefined();
        expect(fixture.nativeElement.textContent.trim()).toBe('');
        expect(accessCode).not.toHaveBeenCalled();

        await serverRuns(fixture, true);
        expect(shown(fixture)).toBe('123 456');
        await serverRuns(fixture, false);
        expect(shown(fixture)).toBeUndefined();
        accessCode.mockResolvedValue('000042');
        await serverRuns(fixture, true);
        expect(shown(fixture)).toBe('000 042');
        expect(accessCode).toHaveBeenCalledTimes(2);
    });

    it('never shows a code read after the server stopped', async () => {
        let answer: (code: string) => void = () => undefined;
        accessCode.mockReturnValue(
            new Promise<string>((resolve) => (answer = resolve))
        );
        const fixture = await open(true);
        await serverRuns(fixture, false);
        answer('123456');
        await serverRuns(fixture, false);
        expect(shown(fixture)).toBeUndefined();
        // Nor at the next visit, before it is read again.
        fixture.destroy();
        accessCode.mockReturnValue(new Promise<string>(() => undefined));
        expect(shown(await open(true))).toBe('');
    });

    // 5-REGLAGES-SAUVEGARDE-ET-TELEPHONE-VIDES-D-ABORD-F3
    it('opens again on the digits read last, until they are read again', async () => {
        (await open(true)).destroy();
        let answer: (code: string) => void = () => undefined;
        accessCode.mockReturnValue(
            new Promise<string>((resolve) => (answer = resolve))
        );
        const fixture = await open(true);
        expect(shown(fixture)).toBe('123 456');
        answer('000042');
        await serverRuns(fixture, true);
        expect(shown(fixture)).toBe('000 042');
    });

    it('shows nothing when the code cannot be read', async () => {
        accessCode.mockRejectedValue(new Error('private detail'));
        const fixture = await open(true);
        expect(shown(fixture)).toBeUndefined();
        expect(fixture.nativeElement.textContent).not.toContain('private');
    });

    // 3R-SERVEUR-CODE-TEL-PLACE (Hugo, 6 Dec 2026 at 23:05: « refait les
    // emplacements pour le code pour le tel »): no more giant digits. Jest
    // strips the components' styles (no <style> in the test page), so the
    // sizes are read where they are set, for each class the digits carry.
    it('shows the digits at the size of a setting, not the big size of before', async () => {
        const fixture = await open(true);
        const codeElement = (
            fixture.nativeElement as HTMLElement
        ).querySelector(
            '[data-test-id="hosted-server-phone-code-digits"]'
        ) as HTMLElement;
        const source = readFileSync(
            fileURLToPath(
                new URL(
                    './settings-hosted-phone-code.component.ts',
                    import.meta.url
                )
            ),
            'utf8'
        );
        const sizes = Array.from(codeElement.classList).flatMap((name) =>
            Array.from(
                source.matchAll(new RegExp(`\\.${name}\\s*\\{([^}]*)\\}`, 'g'))
            )
                .map((rule) =>
                    /font-size:\s*([^;]+);/.exec(rule[1])?.[1].trim()
                )
                .filter((size): size is string => !!size)
        );
        expect(sizes).not.toContain('2.25rem');
        expect(sizes).toEqual(['15px']);
    });

    it('keeps the place of the code while it is read, then fills it there', async () => {
        let answer: (code: string) => void = () => undefined;
        accessCode.mockReturnValue(
            new Promise<string>((resolve) => (answer = resolve))
        );
        const fixture = await open(true);
        const host = fixture.nativeElement as HTMLElement;
        const place = host.querySelector(
            '[data-test-id="hosted-server-phone-code"]'
        );
        expect(place?.textContent).toContain('HOSTED_SERVER.PHONE_CODE');
        expect(shown(fixture)).toBe('');

        answer('746918');
        await serverRuns(fixture, true);
        expect(
            host.querySelector('[data-test-id="hosted-server-phone-code"]')
        ).toBe(place);
        expect(shown(fixture)).toBe('746 918');
    });
});

// 3R-SERVEUR-CODE-TEL-PLACE: on the server page, the code sits in the line of
// the address the phone opens, inside the PC's server card — not in a second
// box below it. The section projects it there; the card's slot
// (`<ng-content select="app-settings-hosted-phone-code" />`, right after the
// address in `settings-hosted-server.component.html`) puts it in the line.
describe('the phone code on the server page', () => {
    const win = window as { electron?: unknown };
    const originalElectron = win.electron;
    const lanUrl = 'http://192.168.1.28:4334';
    const localUrl = 'http://127.0.0.1:4334';
    let status: jest.Mock;
    let accessCode: jest.Mock;

    beforeEach(async () => {
        status = jest.fn().mockResolvedValue({
            state: 'running',
            localUrl,
            lanUrl,
        });
        accessCode = jest.fn().mockResolvedValue('746918');
        win.electron = {
            hostedServerControl: status,
            hostedServerAccessCode: accessCode,
        };
        await TestBed.configureTestingModule({
            imports: [
                SettingsServerSectionComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: SourceSyncService,
                    useValue: {
                        connection: null,
                        connectionReadFailed: false,
                        state: signal('idle'),
                        stateKey: signal('SOURCE_SYNC.STATE_idle'),
                        errorKey: signal<string | null>(null),
                        lastSync: signal<number | null>(null),
                        refresh: jest.fn(),
                    },
                },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        win.electron = originalElectron;
        TestBed.resetTestingModule();
    });

    type Page = ComponentFixture<SettingsServerSectionComponent>;
    /** What the page shows once the server's status and its code are read. */
    const look = async (fixture: Page) => {
        for (let turn = 0; turn < 3; turn++) {
            fixture.detectChanges();
            await new Promise((resolve) => setTimeout(resolve));
        }
        fixture.detectChanges();
        const page = fixture.nativeElement as HTMLElement;
        return {
            page,
            addressElement: page.querySelector(
                '[data-test-id="hosted-server-address"]'
            ) as HTMLElement | null,
            codeElement: page.querySelector(
                '[data-test-id="hosted-server-phone-code-digits"]'
            ) as HTMLElement | null,
        };
    };
    const openPage = () =>
        look(TestBed.createComponent(SettingsServerSectionComponent));

    it('puts the code right beside the address, in the same line of the server card', async () => {
        const { page, addressElement, codeElement } = await openPage();
        expect(addressElement?.textContent?.trim()).toBe(lanUrl);
        expect(codeElement?.textContent?.trim()).toBe('746 918');
        const row = page.querySelector('.hosted-controls') as HTMLElement;
        expect(row.contains(codeElement)).toBe(true);
        expect(row.contains(addressElement)).toBe(true);
        // Right after the address, before « Copier l'adresse ».
        expect(addressElement?.nextElementSibling?.contains(codeElement)).toBe(
            true
        );
        expect(codeElement?.closest('.server-fields')).toBe(
            addressElement?.closest('.server-fields')
        );
    });

    it('keeps the code in its line when the server is only on this PC', async () => {
        status.mockResolvedValue({ state: 'running', localUrl });
        const { page, addressElement, codeElement } = await openPage();
        expect(addressElement).toBeNull();
        expect(codeElement?.textContent?.trim()).toBe('746 918');
        const row = page.querySelector('.hosted-controls') as HTMLElement;
        expect(row.contains(codeElement)).toBe(true);
    });

    it('puts the new code in the same line when the server starts again', async () => {
        const fixture = TestBed.createComponent(SettingsServerSectionComponent);
        await look(fixture);
        const server = fixture.componentInstance.hostedServer();
        server?.status.set({ state: 'stopped' });
        const stopped = await look(fixture);
        expect(stopped.codeElement).toBeNull();

        accessCode.mockResolvedValue('000042');
        server?.status.set({ state: 'running', localUrl, lanUrl });
        const { page, addressElement, codeElement } = await look(fixture);
        expect(codeElement?.textContent?.trim()).toBe('000 042');
        const row = page.querySelector('.hosted-controls') as HTMLElement;
        expect(row.contains(codeElement)).toBe(true);
        expect(addressElement?.nextElementSibling?.contains(codeElement)).toBe(
            true
        );
    });

    it('shows neither the code nor the address while the server is stopped', async () => {
        status.mockResolvedValue({ state: 'stopped' });
        const { page, addressElement, codeElement } = await openPage();
        expect(addressElement).toBeNull();
        expect(codeElement).toBeNull();
        expect(
            page.querySelector('[data-test-id="hosted-server-phone-code"]')
        ).toBeNull();
    });
});
