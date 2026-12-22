import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    ViewEncapsulation,
} from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslateModule } from '@ngx-translate/core';
import { CoverSize } from '@iptvnator/shared/interfaces';
import {
    RadioGroupDirective,
    RadioOptionDirective,
} from '@iptvnator/ui/components/radio-group';
import { CoverSizeOption } from './settings.models';
import { markSectionForCheckOnFormEvents } from './settings-section-form-render';
import { SettingChangedDirective } from './setting-changed.directive';

@Component({
    selector: 'app-settings-appearance-section',
    imports: [
        SettingChangedDirective,
        ReactiveFormsModule,
        MatSlideToggleModule,
        TranslateModule,
        RadioGroupDirective,
        RadioOptionDirective,
    ],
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
