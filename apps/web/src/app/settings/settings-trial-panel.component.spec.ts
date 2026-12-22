import { TestBed } from '@angular/core/testing';
import { FormControl, FormGroup } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { CoverSize, Theme } from '@iptvnator/shared/interfaces';
import type { SettingsLook } from './settings-form.facade';
import {
    SETTINGS_COVER_SIZE_OPTIONS,
    SETTINGS_THEME_OPTIONS,
} from './settings-options';
import {
    isAppearanceTrial,
    SettingsTrialPanelComponent,
} from './settings-trial-panel.component';

describe('isAppearanceTrial (T20 R3)', () => {
    it('is a trial only when every staged edit is on Appearance', () => {
        expect(isAppearanceTrial([])).toBe(false);
        expect(isAppearanceTrial(['theme'])).toBe(true);
        expect(isAppearanceTrial(['coverSize', 'showCoverTitles'])).toBe(true);
        expect(isAppearanceTrial(['theme', 'language'])).toBe(false);
        expect(isAppearanceTrial(['dashboardRails.hero'])).toBe(false);
    });
});

describe('SettingsTrialPanelComponent (T20 R3)', () => {
    // The look as last saved, which « Revenir » brings back.
    const saved: SettingsLook = {
        theme: Theme.AuroraTheme,
        coverSize: 'small',
        showCoverTitles: true,
    };

    async function render(
        paths: string[],
        staged: { theme: Theme; coverSize: CoverSize; showCoverTitles: boolean }
    ) {
        await TestBed.configureTestingModule({
            imports: [SettingsTrialPanelComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            THEMES: { AURORA_THEME: 'Aurora', DARK_THEME: 'Sombre' },
            SETTINGS: {
                COVER_SIZE_SMALL: 'Petite',
                COVER_SIZE_LARGE: 'Grande',
                TRIAL_TITLE: 'Essai :',
                TRIAL_TITLES_SHOWN: 'titres affichés',
                TRIAL_TITLES_HIDDEN: 'titres cachés',
                TRIAL_NOTE_THEME:
                    'Si tu ne gardes pas l’essai, l’app revient en {{theme}}.',
                TRIAL_NOTE_STAGED: 'L’app le prend quand tu gardes l’essai.',
                TRIAL_KEEP: 'Garder',
                TRIAL_REVERT_TO: 'Revenir à {{name}}',
                TRIAL_REVERT: 'Revenir',
            },
        });
        translate.use('fr');
        const form = new FormGroup({
            theme: new FormControl(staged.theme),
            coverSize: new FormControl(staged.coverSize),
            showCoverTitles: new FormControl(staged.showCoverTitles),
        });
        const fixture = TestBed.createComponent(SettingsTrialPanelComponent);
        fixture.componentRef.setInput('paths', paths);
        fixture.componentRef.setInput('form', form);
        fixture.componentRef.setInput('saved', saved);
        fixture.componentRef.setInput('themeOptions', SETTINGS_THEME_OPTIONS);
        fixture.componentRef.setInput(
            'coverSizeOptions',
            SETTINGS_COVER_SIZE_OPTIONS
        );
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        const text = (testId: string) =>
            root
                .querySelector(`[data-test-id="${testId}"]`)
                // Ordinary blanks only: the French « Essai : » keeps its
                // no-break space.
                ?.textContent?.replace(/[ \t\r\n]+/g, ' ')
                .trim();
        return { fixture, root, text };
    }

    it('names the theme in trial and the saved one « Revenir » brings back', async () => {
        const { text, root } = await render(['theme'], {
            theme: Theme.DarkTheme,
            coverSize: 'small',
            showCoverTitles: true,
        });
        expect(text('settings-trial-title')).toBe('Essai : Sombre');
        expect(text('settings-trial-note')).toBe(
            'Si tu ne gardes pas l’essai, l’app revient en Aurora.'
        );
        expect(text('save-settings')).toBe('Garder');
        expect(text('discard-settings')).toBe('Revenir à Aurora');
        // Keep is the form's submit, as the bar's Save was.
        expect(
            root
                .querySelector('[data-test-id="save-settings"]')
                ?.getAttribute('type')
        ).toBe('submit');
    });

    it('draws as many covers as the staged size puts in a row, with their titles', async () => {
        const { root, text } = await render(['coverSize', 'showCoverTitles'], {
            theme: Theme.AuroraTheme,
            coverSize: 'large',
            showCoverTitles: false,
        });
        expect(root.querySelectorAll('.settings-trial__cover')).toHaveLength(5);
        expect(
            root
                .querySelector('.settings-trial__covers')
                ?.classList.contains('settings-trial__covers--titles')
        ).toBe(false);
        expect(text('settings-trial-title')).toBe(
            'Essai : Grande · titres cachés'
        );
        // Nothing the app shows yet: no theme to come back to, and two
        // things in trial, so « Revenir » names none.
        expect(text('settings-trial-note')).toBe(
            'L’app le prend quand tu gardes l’essai.'
        );
        expect(text('discard-settings')).toBe('Revenir');
    });

    it('asks the page to discard, and cannot keep an invalid form', async () => {
        const { fixture, root } = await render(['coverSize'], {
            theme: Theme.AuroraTheme,
            coverSize: 'large',
            showCoverTitles: true,
        });
        let reverted = 0;
        fixture.componentInstance.revert.subscribe(() => reverted++);
        (
            root.querySelector(
                '[data-test-id="discard-settings"]'
            ) as HTMLButtonElement
        ).click();
        expect(reverted).toBe(1);
        expect(
            root.querySelector('[data-test-id="discard-settings"]')?.textContent
        ).toContain('Revenir à Petite');

        fixture.componentRef.setInput('canSave', false);
        fixture.detectChanges();
        expect(
            (
                root.querySelector(
                    '[data-test-id="save-settings"]'
                ) as HTMLButtonElement
            ).disabled
        ).toBe(true);
    });
});
