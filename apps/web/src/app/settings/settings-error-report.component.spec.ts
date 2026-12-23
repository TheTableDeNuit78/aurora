import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { SettingsErrorReportComponent } from './settings-error-report.component';

type Copied = { success: boolean; errors: number };

/**
 * Réglages ▸ Général ▸ Dépannage, « Copier le rapport » (IDEE-199, Hugo's
 * choice of 22 Dec 2026): what the button says once the PC answered.
 */
describe('SettingsErrorReportComponent', () => {
    const originalElectron = window.electron;

    afterEach(() => {
        window.electron = originalElectron;
    });

    function render(copyErrorReport?: () => Promise<Copied>) {
        window.electron = {
            copyErrorReport,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            imports: [SettingsErrorReportComponent, TranslateModule.forRoot()],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            SETTINGS: {
                ERROR_REPORT_COPY: 'Copier le rapport',
                ERROR_REPORT_COPIED: 'Rapport copié',
                ERROR_REPORT_COPIED_EMPTY: 'Aucune erreur notée',
                ERROR_REPORT_FAILED: 'Pas copié, réessaie.',
            },
        });
        translate.use('fr');
        const fixture = TestBed.createComponent(SettingsErrorReportComponent);
        fixture.detectChanges();
        const find = <T extends HTMLElement>(id: string) =>
            (fixture.nativeElement as HTMLElement).querySelector(
                `[data-test-id="${id}"]`
            ) as T;
        const button = find<HTMLButtonElement>('error-report-copy');
        const said = () => find('error-report-said').textContent?.trim();
        const click = () => {
            button.click();
            fixture.detectChanges();
        };
        const settle = async () => {
            await new Promise((done) => setTimeout(done));
            fixture.detectChanges();
        };
        return { button, said, click, settle };
    }

    it('says nothing before the click, then waits for the PC, once', async () => {
        let answer: (copied: Copied) => void = () => undefined;
        const copy = jest.fn(
            () => new Promise<Copied>((resolve) => (answer = resolve))
        );
        const { button, said, click, settle } = render(copy);

        expect(button.textContent?.trim()).toBe('Copier le rapport');
        expect(said()).toBe('');
        expect(copy).not.toHaveBeenCalled();

        click();
        expect(button.disabled).toBe(true);
        click();
        expect(copy).toHaveBeenCalledTimes(1);

        answer({ success: true, errors: 3 });
        await settle();
        expect(said()).toBe('Rapport copié');
        expect(button.disabled).toBe(false);

        // Said again at each click: nothing is left of the copy before.
        click();
        expect(said()).toBe('');
        answer({ success: true, errors: 0 });
        await settle();
        expect(said()).toBe('Aucune erreur notée');
    });

    it.each([
        ['the clipboard held', async () => ({ success: false, errors: 3 })],
        ['the PC in error', () => Promise.reject(new Error('IPC'))],
        ['a bridge of before', undefined],
    ])('says that nothing was copied: %s', async (_name, copy) => {
        const { button, said, click, settle } = render(copy);

        click();
        await settle();

        expect(said()).toBe('Pas copié, réessaie.');
        expect(button.disabled).toBe(false);
    });
});
