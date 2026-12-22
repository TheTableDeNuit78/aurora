import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { FormGroup } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { CoverSize, Theme } from '@iptvnator/shared/interfaces';
import { sectionOfSettingsPath } from './settings-change-tracking';
import type { SettingsLook } from './settings-form.facade';
import { CoverSizeOption, ThemeOption } from './settings.models';

/**
 * Staged edits that all belong to Appearance are a trial (mock-up
 * reglages.html, frame 3, idea 1): the save bar becomes this panel beside
 * the Appearance cards. Anything staged elsewhere keeps the bar.
 */
export function isAppearanceTrial(paths: readonly string[]): boolean {
    return (
        paths.length > 0 &&
        paths.every((path) => sectionOfSettingsPath(path) === 'appearance')
    );
}

/** Covers in a row of the preview, by cover size — the mock-up shows 7
 * for « Petites ». */
export const TRIAL_PREVIEW_COLUMNS: Readonly<Record<CoverSize, number>> = {
    xsmall: 8,
    small: 7,
    medium: 6,
    large: 5,
};

/** The mock-up's covers (`.i1-jaqs`): their art and the two progress bars. */
const PREVIEW_COVERS: readonly { art: string; progress: number }[] = [
    { art: 'linear-gradient(160deg, #2f5e1c, #10250b)', progress: 60 },
    { art: 'linear-gradient(160deg, #7a1029, #2a0a14)', progress: 0 },
    { art: 'linear-gradient(160deg, #1c4a5e, #0a1d26)', progress: 25 },
    { art: 'linear-gradient(160deg, #5e4410, #2a1e06)', progress: 0 },
    { art: 'linear-gradient(160deg, #5e1746, #25091b)', progress: 0 },
    { art: 'linear-gradient(160deg, #4a2a5e, #1b0f26)', progress: 0 },
    { art: 'linear-gradient(160deg, #24406b, #0e1a2c)', progress: 0 },
    { art: 'linear-gradient(160deg, #3d3d4a, #15151b)', progress: 0 },
];

interface TrialPart {
    path: 'theme' | 'coverSize' | 'showCoverTitles';
    /** Translation key of the staged value's name */
    staged: string;
    /** Translation key of the saved value's name */
    saved: string;
}

/**
 * The trial of frame 3: the Home page drawn with the staged look, then
 * « Essai : X » with « Garder » (Save) and « Revenir à Y » (Discard). The
 * theme is already applied to the whole app while it is staged (IPTVnator's
 * live preview), so the note says what « Revenir » brings back instead of
 * the mock-up's « l'app reste en Iris ».
 */
@Component({
    selector: 'app-settings-trial-panel',
    imports: [TranslateModule],
    templateUrl: './settings-trial-panel.component.html',
    styleUrl: './settings-trial-panel.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsTrialPanelComponent {
    /** Staged paths that differ from the saved settings */
    readonly paths = input.required<readonly string[]>();
    readonly form = input.required<FormGroup>();
    /** The look as last saved: what « Revenir » brings back */
    readonly saved = input.required<SettingsLook>();
    readonly themeOptions = input.required<readonly ThemeOption[]>();
    readonly coverSizeOptions = input.required<readonly CoverSizeOption[]>();
    readonly canSave = input(true);
    readonly revert = output<void>();

    /** What is in trial, theme first, as the cards read. */
    readonly parts = computed<TrialPart[]>(() => {
        const paths = new Set(this.paths());
        const staged = this.form().getRawValue() as {
            theme: Theme;
            coverSize: CoverSize;
            showCoverTitles: boolean;
        };
        const saved = this.saved();
        const parts: TrialPart[] = [];
        if (paths.has('theme')) {
            parts.push({
                path: 'theme',
                staged: this.themeKey(staged.theme),
                saved: this.themeKey(saved.theme),
            });
        }
        if (paths.has('coverSize')) {
            parts.push({
                path: 'coverSize',
                staged: this.coverSizeKey(staged.coverSize),
                saved: this.coverSizeKey(saved.coverSize),
            });
        }
        if (paths.has('showCoverTitles')) {
            parts.push({
                path: 'showCoverTitles',
                staged: titlesKey(staged.showCoverTitles),
                saved: titlesKey(saved.showCoverTitles),
            });
        }
        return parts;
    });

    /** The saved theme's name while the theme is in trial */
    readonly savedThemeKey = computed(
        () => this.parts().find((part) => part.path === 'theme')?.saved ?? null
    );

    /** « Revenir à Y » names Y when one thing is in trial. */
    readonly revertToKey = computed(() => {
        const parts = this.parts();
        return parts.length === 1 ? parts[0].saved : null;
    });

    readonly columns = computed(() => {
        const size = (this.form().getRawValue() as { coverSize: CoverSize })
            .coverSize;
        this.paths();
        return TRIAL_PREVIEW_COLUMNS[size] ?? TRIAL_PREVIEW_COLUMNS.medium;
    });

    readonly covers = computed(() => PREVIEW_COVERS.slice(0, this.columns()));

    readonly titles = computed(() => {
        this.paths();
        return (
            (this.form().getRawValue() as { showCoverTitles: boolean })
                .showCoverTitles !== false
        );
    });

    private themeKey(theme: Theme): string {
        return (
            this.themeOptions().find((option) => option.value === theme)
                ?.labelKey ?? `THEMES.${theme}`
        );
    }

    private coverSizeKey(size: CoverSize): string {
        return (
            this.coverSizeOptions().find((option) => option.value === size)
                ?.labelKey ?? 'SETTINGS.COVER_SIZE_MEDIUM'
        );
    }
}

function titlesKey(shown: boolean): string {
    return shown
        ? 'SETTINGS.TRIAL_TITLES_SHOWN'
        : 'SETTINGS.TRIAL_TITLES_HIDDEN';
}
