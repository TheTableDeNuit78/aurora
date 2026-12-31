import { TestBed } from '@angular/core/testing';
import { FormControl, FormGroup } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { CoverSize } from '@iptvnator/shared/interfaces';
import { MiniPlayerObstacles } from '@iptvnator/ui/components/mini-player-keep-clear';
import type { SettingsLook } from './settings-form.facade';
import { SETTINGS_COVER_SIZE_OPTIONS } from './settings-options';
import {
    isAppearanceTrial,
    SettingsTrialPanelComponent,
} from './settings-trial-panel.component';

describe('isAppearanceTrial (T20 R3)', () => {
    it('is a trial only when every staged edit is on Appearance', () => {
        expect(isAppearanceTrial([])).toBe(false);
        expect(isAppearanceTrial(['coverSize'])).toBe(true);
        expect(isAppearanceTrial(['coverSize', 'showCoverTitles'])).toBe(true);
        expect(isAppearanceTrial(['coverSize', 'language'])).toBe(false);
        expect(isAppearanceTrial(['dashboardRails.hero'])).toBe(false);
    });

    // 4-20: the panel previews covers; a new top bar order keeps the bar.
    it('is no trial with a new top bar order', () => {
        expect(isAppearanceTrial(['barOrder'])).toBe(false);
        expect(isAppearanceTrial(['coverSize', 'barOrder'])).toBe(false);
    });
});

describe('SettingsTrialPanelComponent (T20 R3)', () => {
    // The look as last saved, which « Revenir » brings back.
    const saved: SettingsLook = {
        coverSize: 'small',
        showCoverTitles: true,
    };

    async function render(
        paths: string[],
        staged: { coverSize: CoverSize; showCoverTitles: boolean }
    ) {
        await TestBed.configureTestingModule({
            imports: [SettingsTrialPanelComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            SETTINGS: {
                COVER_SIZE_SMALL: 'Petite',
                COVER_SIZE_LARGE: 'Grande',
                TRIAL_TITLE: 'Essai :',
                TRIAL_TITLES_SHOWN: 'titres affichés',
                TRIAL_TITLES_HIDDEN: 'titres cachés',
                TRIAL_NOTE_STAGED: 'L’app le prend quand tu gardes l’essai.',
                TRIAL_KEEP: 'Garder',
                TRIAL_REVERT_TO: 'Revenir à {{name}}',
                TRIAL_REVERT: 'Revenir',
            },
        });
        translate.use('fr');
        const form = new FormGroup({
            coverSize: new FormControl(staged.coverSize),
            showCoverTitles: new FormControl(staged.showCoverTitles),
        });
        const fixture = TestBed.createComponent(SettingsTrialPanelComponent);
        fixture.componentRef.setInput('paths', paths);
        fixture.componentRef.setInput('form', form);
        fixture.componentRef.setInput('saved', saved);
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

    it('names the size in trial and the saved one « Revenir » brings back', async () => {
        const { text, root } = await render(['coverSize'], {
            coverSize: 'large',
            showCoverTitles: true,
        });
        expect(text('settings-trial-title')).toBe('Essai : Grande');
        expect(text('settings-trial-note')).toBe(
            'L’app le prend quand tu gardes l’essai.'
        );
        expect(text('save-settings')).toBe('Garder');
        expect(text('discard-settings')).toBe('Revenir à Petite');
        // Keep is the form's submit, as the bar's Save was; as that bar, it
        // is never under the mini-player, a phone's neither.
        const keep = root.querySelector('[data-test-id="save-settings"]');
        expect(keep?.getAttribute('type')).toBe('submit');
        const [box] = TestBed.inject(MiniPlayerObstacles).bars.elements();
        expect(box?.contains(keep)).toBe(true);
    });

    it('draws as many covers as the staged size puts in a row, with their titles', async () => {
        const { root, text } = await render(['coverSize', 'showCoverTitles'], {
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
        // Nothing the app shows yet, and two things in trial: « Revenir »
        // names none.
        expect(text('settings-trial-note')).toBe(
            'L’app le prend quand tu gardes l’essai.'
        );
        expect(text('discard-settings')).toBe('Revenir');
    });

    it('asks the page to discard, and cannot keep an invalid form', async () => {
        const { fixture, root } = await render(['coverSize'], {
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
