import {
    ChangeDetectionStrategy,
    Component,
    inject,
    input,
    output,
    ViewEncapsulation,
} from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslateModule } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    BAR_SCREEN_DEFAULT_ORDER,
    type BarScreenKey,
    CoverSize,
    normalizeBarOrder,
} from '@iptvnator/shared/interfaces';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import {
    RadioGroupDirective,
    RadioOptionDirective,
} from '@iptvnator/ui/components/radio-group';
import { fingerPhone, touchPhone } from '@iptvnator/workspace/shell/util';
import { CoverSizeOption } from './settings.models';
import { markSectionForCheckOnFormEvents } from './settings-section-form-render';
import { SettingChangedDirective } from './setting-changed.directive';
import { SettingsOrderListComponent } from './settings-order-list.component';

/** Each screen of the top bar by the name the bar writes. */
export const BAR_SCREEN_LABEL_KEYS: Readonly<Record<BarScreenKey, string>> = {
    home: 'WORKSPACE.SHELL.BAR.HOME',
    movies: 'WORKSPACE.SHELL.BAR.MOVIES',
    series: 'WORKSPACE.SHELL.BAR.SERIES',
    live: 'WORKSPACE.SHELL.BAR.LIVE',
    favorites: 'WORKSPACE.SHELL.BAR.FAVORITES',
    downloads: 'WORKSPACE.SHELL.BAR.DOWNLOADS',
    history: 'WORKSPACE.SHELL.BAR.HISTORY',
};

@Component({
    selector: 'app-settings-appearance-section',
    imports: [
        SettingChangedDirective,
        SettingsOrderListComponent,
        ReactiveFormsModule,
        MatFormFieldModule,
        MatSelectModule,
        MatSlideToggleModule,
        TranslateModule,
        RadioGroupDirective,
        RadioOptionDirective,
    ],
    // The phone's cover-size select is a <mat-form-field>: the app's defaults
    // per component, never in the root injector (ui:form-field-defaults).
    providers: [provideFormFieldDefaults()],
    templateUrl: './settings-appearance-section.component.html',
    styleUrl: './_theme-picker.scss',
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { style: 'display: contents' },
})
export class SettingsAppearanceSectionComponent {
    private readonly runtime = inject(RuntimeCapabilitiesService);

    readonly form = input.required<FormGroup>();
    readonly coverSizeOptions = input.required<CoverSizeOption[]>();
    readonly selectCoverSize = output<CoverSize>();
    /** The top bar's new order (idea 4, 4-20), staged by the facade. */
    readonly barOrderChange = output<BarScreenKey[]>();

    readonly barScreenLabelKeys = BAR_SCREEN_LABEL_KEYS;
    readonly barOrigin = BAR_SCREEN_DEFAULT_ORDER;

    /**
     * A phone held upright shows the size and a chevron, its four steps
     * hidden (the phone's mock-up, reglages.html:130-134, `.cache-tel`): the
     * choice opens from the line, like the other choices there. Its bottom
     * bar keeps the mock-up's four screens: no order to choose there.
     */
    readonly phone = touchPhone();
    /**
     * That phone without a stylus nor a mouse: the titles always stay under
     * the covers there (`CoverTitlesService`), so their switch would change
     * nothing (Hugo, 7 Dec 2026 at 21:36, #2188; choice C395 c).
     */
    readonly fingerPhone = fingerPhone();

    constructor() {
        markSectionForCheckOnFormEvents(this.form);
    }

    /** The chosen notch of the cover-size slider (0 = the smallest); the
     * section re-renders on every form event, so this follows Discard. */
    coverSizeStep(): number {
        const value = this.form().value.coverSize;
        return Math.max(
            0,
            this.coverSizeOptions().findIndex(
                (option) => option.value === value
            )
        );
    }

    /** The staged order; the section re-renders on every form event, so
     * this follows Discard and the reset. */
    barOrder(): BarScreenKey[] {
        return normalizeBarOrder(this.form().value.barOrder);
    }

    /** The screens the list shows: « Téléchargements » only where the bar
     * has it (the PC app). */
    barScreens(): BarScreenKey[] {
        return this.barOrder().filter(
            (key) => key !== 'downloads' || this.runtime.supportsDownloads
        );
    }
}
