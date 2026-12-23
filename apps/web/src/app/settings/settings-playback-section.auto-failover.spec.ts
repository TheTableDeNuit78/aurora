import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { StreamFormat, VideoPlayer } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsPlaybackSectionComponent } from './settings-playback-section.component';

/**
 * Who gets offered VOD auto-failover: every build that can hold several
 * sources of a film (Electron); the PWA has nothing to fail over to.
 */
describe('SettingsPlaybackSectionComponent — VOD auto-failover', () => {
    let fixture: ComponentFixture<SettingsPlaybackSectionComponent>;

    const settingRow = (): Element | null =>
        fixture.nativeElement.querySelector(
            '[data-test-id="vod-auto-failover-setting"]'
        );

    function render(supported = true): void {
        fixture.componentRef.setInput('form', createForm());
        fixture.componentRef.setInput('supportsVodMultiSource', supported);
        fixture.detectChanges();
    }

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                SettingsPlaybackSectionComponent,
                NoopAnimationsModule,
                ReactiveFormsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(SettingsPlaybackSectionComponent);
        fixture.componentRef.setInput('streamFormatEnum', StreamFormat);
    });

    it('offers the toggle', () => {
        render();

        expect(settingRow()).not.toBeNull();
    });

    it('stays hidden in the PWA, where there is nothing to fail over to', () => {
        render(false);

        expect(settingRow()).toBeNull();
    });
});

function createForm(): FormGroup {
    return new FormGroup({
        player: new FormControl(VideoPlayer.Html5Player),
        webPlayerSharedControls: new FormControl(false),
        detailTrailerBackdrop: new FormControl(false),
        showCaptions: new FormControl(false),
        subtitlesWhenMuted: new FormControl(true),
        subtitlesAfterBack: new FormControl(true),
        playerUpNextRail: new FormControl(true),
        seriesAutoplay: new FormControl(true),
        playerUpNextCard: new FormControl(true),
        fullscreenChannelPanel: new FormControl(true),
        streamFormat: new FormControl(StreamFormat.AutoStreamFormat),
        vodAutoFailover: new FormControl(false),
        preferredAudioLanguage: new FormControl(''),
        preferredSubtitleLanguage: new FormControl(''),
        filmPictureFormat: new FormControl('no'),
        seriesPictureFormat: new FormControl('no'),
        channelPictureFormat: new FormControl('no'),
    });
}
