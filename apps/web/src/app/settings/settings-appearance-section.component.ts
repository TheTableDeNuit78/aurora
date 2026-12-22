import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    ViewEncapsulation,
} from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslateModule } from '@ngx-translate/core';
import { CoverSize } from '@iptvnator/shared/interfaces';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import {
    RadioGroupDirective,
    RadioOptionDirective,
} from '@iptvnator/ui/components/radio-group';
import { touchPhone } from '@iptvnator/workspace/shell/util';
import { CoverSizeOption } from './settings.models';
import { markSectionForCheckOnFormEvents } from './settings-section-form-render';
import { SettingChangedDirective } from './setting-changed.directive';

@Component({
    selector: 'app-settings-appearance-section',
    imports: [
        SettingChangedDirective,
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
    styleUrls: ['./_theme-picker.scss'],
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { style: 'display: contents' },
})
export class SettingsAppearanceSectionComponent {
    readonly form = input.required<FormGroup>();
    readonly coverSizeOptions = input.required<CoverSizeOption[]>();
    readonly selectCoverSize = output<CoverSize>();

    /**
     * A phone held upright shows the size and a chevron, its four steps
     * hidden (the phone's mock-up, reglages.html:130-134, `.cache-tel`): the
     * choice opens from the line, like the other choices there.
     */
    readonly phone = touchPhone();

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
}
