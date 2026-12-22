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
    StreamFormat,
    reportsPlaybackFailures,
} from '@iptvnator/shared/interfaces';
import { trackLanguageOptions } from './settings-track-languages';
import { markSectionForCheckOnFormEvents } from './settings-section-form-render';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { SettingChangedDirective } from './setting-changed.directive';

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

    readonly streamFormatEnum = input.required<typeof StreamFormat>();
    readonly isDesktop = input(false);
    /**
     * Cross-playlist movie matching is Electron-only, so the auto-failover
     * toggle would control nothing in the PWA.
     */
    readonly supportsVodMultiSource = input(false);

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
     * HTML5 is the only player (P18d turns a saved MPV/VLC into it), but this
     * still reads the saved `player`: the form keeps that control.
     */
    isWebPlayerSelected(): boolean {
        return reportsPlaybackFailures(this.form().value.player);
    }

    /**
     * The fullscreen channel panel lives inside the fullscreen element the
     * shared controls own (the player view host). The legacy vendor chrome
     * fullscreens the engine's own element and external MPV/VLC own their
     * own window, so in both cases the toggle would control nothing.
     */
    supportsFullscreenChannelPanel(): boolean {
        return this.usesSharedControls();
    }

    /** The Up next card is part of the shared controls. */
    supportsUpNextCard(): boolean {
        return this.usesSharedControls();
    }

    private usesSharedControls(): boolean {
        return (
            this.isWebPlayerSelected() &&
            this.form().value.webPlayerSharedControls !== false
        );
    }
}
