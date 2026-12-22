import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsHostedPhoneCodeComponent } from './settings-hosted-phone-code.component';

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
    });

    it('shows nothing when the code cannot be read', async () => {
        accessCode.mockRejectedValue(new Error('private detail'));
        const fixture = await open(true);
        expect(shown(fixture)).toBeUndefined();
        expect(fixture.nativeElement.textContent).not.toContain('private');
    });
});
