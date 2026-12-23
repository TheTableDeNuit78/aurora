import { CommonModule } from '@angular/common';
import {
    Component,
    input,
    computed,
    inject,
    ViewEncapsulation,
    ChangeDetectionStrategy,
} from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services';
import {
    type StartPictureFormat,
    StreamFormat,
} from '@iptvnator/shared/interfaces';
import { trackLanguageOptions } from './settings-track-languages';
import { markSectionForCheckOnFormEvents } from './settings-section-form-render';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { SettingChangedDirective } from './setting-changed.directive';
import { touchPhone } from '@iptvnator/workspace/shell/util';

/** The formats a title can start in (idea 4), under their player names. */
const PICTURE_FORMAT_OPTIONS: ReadonlyArray<{
    readonly value: StartPictureFormat;
    readonly labelKey: string;
}> = [
    { value: 'no', labelKey: 'EMBEDDED_MPV.PLAYER.ASPECT_DEFAULT' },
    { value: 'cover', labelKey: 'EMBEDDED_MPV.PLAYER.ASPECT_FILLED' },
    { value: 'zoom', labelKey: 'EMBEDDED_MPV.PLAYER.ASPECT_ENLARGED' },
];

@Component({
    selector: 'app-settings-playback-section',
    providers: [provideFormFieldDefaults()],
    imports: [
        SettingChangedDirective,
        CommonModule,
        MatFormFieldModule,
        MatIconModule,
        MatSelectModule,
        MatSlideToggleModule,
        ReactiveFormsModule,
        TranslateModule,
    ],
    templateUrl: './settings-playback-section.component.html',
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    styles: [':host { display: contents; }'],
})
export class SettingsPlaybackSectionComponent {
    readonly form = input.required<FormGroup>();
    /** A phone held upright: the fullscreen list opens under the finger. */
    readonly phone = touchPhone();

    readonly streamFormatEnum = input.required<typeof StreamFormat>();
    /**
     * Cross-playlist movie matching is Electron-only, so the auto-failover
     * toggle would control nothing in the PWA.
     */
    readonly supportsVodMultiSource = input(false);

    readonly pictureFormats = PICTURE_FORMAT_OPTIONS;

    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    /**
     * The choices of the two preferred track language lists (idea 36):
     * « None », then the languages named in the app's language.
     */
    readonly trackLanguageOptions = computed(() => {
        this.languageTick();
        return trackLanguageOptions(
            this.translate.currentLang || this.translate.defaultLang || 'fr',
            this.translate.instant('SETTINGS.PREFERRED_LANGUAGE_NONE')
        );
    });

    constructor() {
        markSectionForCheckOnFormEvents(this.form);
    }

    /**
     * The fullscreen channel panel lives inside the fullscreen element the
     * shared controls own (the player view host). The legacy vendor chrome
     * fullscreens the engine's own element, so the toggle would control
     * nothing there.
     */
    supportsFullscreenChannelPanel(): boolean {
        return this.usesSharedControls();
    }

    /** The Up next card is part of the shared controls. */
    supportsUpNextCard(): boolean {
        return this.usesSharedControls();
    }

    /** So are the subtitles that come by themselves (idea 16). */
    supportsHelpSubtitles(): boolean {
        return this.usesSharedControls();
    }

    private usesSharedControls(): boolean {
        return this.form().value.webPlayerSharedControls !== false;
    }
}
