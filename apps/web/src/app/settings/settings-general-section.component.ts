import { CommonModule } from '@angular/common';
import { Component, input, ChangeDetectionStrategy } from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslateModule } from '@ngx-translate/core';
import {
    DEFAULT_APP_LANGUAGE,
    Language,
    phoneApp,
    type XtreamUpdatePeriod,
} from '@iptvnator/shared/interfaces';
import { updatePeriodSetting } from './settings-form.utils';
import {
    StartupBehaviorOption,
    StartupWindowModeOption,
} from './settings.models';
import { markSectionForCheckOnFormEvents } from './settings-section-form-render';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { SettingsErrorReportComponent } from './settings-error-report.component';
import { SettingsHiddenTitlesComponent } from './settings-hidden-titles.component';
import { SettingChangedDirective } from './setting-changed.directive';
import { touchPhone } from '@iptvnator/workspace/shell/util';

/**
 * « Nouveautés » (3R-NOUVEAUTES-REGLAGE, C369 1 d): the 4 choices, the hour
 * first, as `XTREAM_UPDATE_PERIODS`.
 */
export const XTREAM_UPDATE_PERIOD_OPTIONS: readonly {
    readonly value: XtreamUpdatePeriod;
    readonly labelKey: string;
}[] = [
    { value: '1h', labelKey: 'SETTINGS.XTREAM_UPDATE_PERIOD_1H' },
    { value: '6h', labelKey: 'SETTINGS.XTREAM_UPDATE_PERIOD_6H' },
    { value: '12h', labelKey: 'SETTINGS.XTREAM_UPDATE_PERIOD_12H' },
    { value: '24h', labelKey: 'SETTINGS.XTREAM_UPDATE_PERIOD_24H' },
];

export interface AppLanguageOption {
    /** The enum key, for the `LANGUAGES.<key>` label. */
    key: string;
    value: string;
}

/**
 * The languages the settings offer. Aurora's interface is French only (Hugo,
 * 17 Nov 2026 at 01:25: « Si je peux avoir que du français, moi je veux que
 * du français »): French, plus a language this profile was shown in while the
 * page is open, so a profile still in English (an IPTVnator one, or the E2E
 * runs that start in English) can come back to French — and never leave it.
 * Sorted by key, as the `keyvalue` pipe sorted them before.
 */
export function offeredAppLanguages(
    languages: Record<string, string>,
    kept: ReadonlySet<string>
): AppLanguageOption[] {
    return Object.entries(languages)
        .filter(
            ([, value]) => value === DEFAULT_APP_LANGUAGE || kept.has(value)
        )
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => ({ key, value }));
}

@Component({
    selector: 'app-settings-general-section',
    providers: [provideFormFieldDefaults()],
    imports: [
        SettingChangedDirective,
        CommonModule,
        MatFormFieldModule,
        MatSelectModule,
        MatSlideToggleModule,
        ReactiveFormsModule,
        SettingsErrorReportComponent,
        SettingsHiddenTitlesComponent,
        TranslateModule,
    ],
    templateUrl: './settings-general-section.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styles: [':host { display: contents; }'],
})
export class SettingsGeneralSectionComponent {
    readonly form = input.required<FormGroup>();
    /** A phone held upright: « Titres masqués » speaks of the finger. */
    readonly phone = touchPhone();

    constructor() {
        // Parent patches (Discard, backup import) change the form outside
        // this OnPush section's events.
        markSectionForCheckOnFormEvents(this.form);
    }

    readonly languageEnum = input.required<typeof Language>();
    /** Every language the form held while this section was shown. */
    private readonly keptLanguages = new Set<string>();

    /** The options of the language select: see `offeredAppLanguages`. */
    offeredLanguages(): AppLanguageOption[] {
        const current = this.form().get('language')?.value;
        if (typeof current === 'string') {
            this.keptLanguages.add(current);
        }
        return offeredAppLanguages(this.languageEnum(), this.keptLanguages);
    }
    readonly startupBehaviorOptions = input.required<StartupBehaviorOption[]>();
    readonly startupWindowModeOptions =
        input.required<StartupWindowModeOption[]>();
    /** Desktop only: the window-mode select needs the main-process mirror and F11 */
    readonly supportsStartupWindowMode = input(false);
    readonly supportsPortalConnectivityGuard = input(false);
    readonly supportsWaitDuringGames = input(false);
    /**
     * The app on the PC (`xtream-daily-update-runtime.ts`) and the phone's
     * (`provider-catalog-kept.ts`, 4.43) only: in a browser « Nouveautés »
     * would change nothing (Hugo, 7 Dec 2026 at 21:36, #2188; choice C395 c).
     */
    readonly supportsXtreamUpdatePeriod = input(false);
    /** The phone app: its own choice, and the words that say what it costs. */
    readonly phoneOwnApp = phoneApp() !== null;
    readonly updatePeriodSetting = updatePeriodSetting();
    /** The app on the PC only: the journal of errors is a file of its own. */
    readonly supportsErrorReport = input(false);
    readonly xtreamUpdatePeriodOptions = XTREAM_UPDATE_PERIOD_OPTIONS;
}
