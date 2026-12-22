import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { StreamFormat, VideoPlayer } from '@iptvnator/shared/interfaces';
import { SettingsPlaybackSectionComponent } from './settings-playback-section.component';

const WEB_PLAYER_SHARED_CONTROLS_LABEL =
    'Unified controls for web players (experimental)';

describe('SettingsPlaybackSectionComponent', () => {
    let fixture: ComponentFixture<SettingsPlaybackSectionComponent>;

    const queryByTestId = (testId: string): Element | null =>
        fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`);

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                SettingsPlaybackSectionComponent,
                NoopAnimationsModule,
                ReactiveFormsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation(
            'en',
            {
                SETTINGS: {
                    WEB_PLAYER_SHARED_CONTROLS:
                        WEB_PLAYER_SHARED_CONTROLS_LABEL,
                },
            },
            true
        );
        translate.use('en');

        fixture = TestBed.createComponent(SettingsPlaybackSectionComponent);
        fixture.componentRef.setInput('form', createForm());
        fixture.componentRef.setInput('streamFormatEnum', StreamFormat);
    });

    // 3R-LECTEURS-HTML5-SEUL-F5 (Hugo, 3 Dec 2026 at 14:18: « garde HTML5
    // seul, par défaut, et supprime les autres »): the player choice and
    // every MPV/VLC row leave the Player card; the shared controls stay.
    it('offers no player choice nor MPV/VLC row, and keeps the shared controls', () => {
        const form = createForm();
        form.controls['mpvPlayerPath'].setValue('C:\\Players\\mpv.exe');
        fixture.componentRef.setInput('form', form);
        fixture.componentRef.setInput('isDesktop', true);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        for (const id of [
            'video-player',
            'mpv-player-path',
            'vlc-player-path',
            'mpv-player-arguments',
            'vlc-player-arguments',
            'external-player-double-click',
        ]) {
            expect(host.querySelector(`[data-setting-id="${id}"]`)).toBeNull();
        }
        expect(
            host.querySelector('[data-test-id="select-video-player"]')
        ).toBeNull();
        expect(
            host.querySelector('[data-setting-id="web-player-shared-controls"]')
        ).not.toBeNull();
        // The hidden MPV/VLC values stay as saved: nothing lost, nothing staged.
        expect(form.getRawValue().player).toBe(VideoPlayer.Html5Player);
        expect(form.getRawValue().mpvPlayerPath).toBe('C:\\Players\\mpv.exe');
        expect(form.dirty).toBe(false);
    });

    it('offers automatic Xtream stream format selection', async () => {
        fixture.detectChanges();

        fixture.nativeElement
            .querySelector('[data-test-id="select-stream-format"]')
            .click();
        fixture.detectChanges();
        await fixture.whenStable();

        const option = document.body.querySelector('[data-test-id="auto"]');

        expect(option).not.toBeNull();
        expect(option?.textContent).toContain('auto');
    });

    it.each([VideoPlayer.Html5Player, VideoPlayer.Html5Player])(
        'shows shared web controls for %s',
        (player) => {
            fixture.componentRef.setInput('form', createForm(player));
            fixture.detectChanges();

            expect(
                queryByTestId('web-player-shared-controls-setting')
            ).not.toBeNull();
        }
    );

    it('binds the shared web controls switch to the settings form', () => {
        const form = createForm();
        form.controls['webPlayerSharedControls'].setValue(true);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();

        const toggle = (
            fixture.nativeElement as HTMLElement
        ).querySelector<HTMLButtonElement>(
            '[data-test-id="web-player-shared-controls-toggle"] button[role="switch"]'
        );

        expect(toggle?.getAttribute('aria-checked')).toBe('true');
    });

    it('labels the rendered shared web controls switch', () => {
        fixture.detectChanges();

        const toggle = (
            fixture.nativeElement as HTMLElement
        ).querySelector<HTMLButtonElement>(
            '[data-test-id="web-player-shared-controls-toggle"] button[role="switch"]'
        );

        expect(toggle?.getAttribute('aria-label')).toBe(
            WEB_PLAYER_SHARED_CONTROLS_LABEL
        );
    });

    // C181 a (Hugo, 29 Nov 2026 at 00:35): S2-7 took the blurred backdrop away
    // from the player (« je veux pas de fond derrière le lecteur »), so the row
    // that switched it on would lie — it leaves the web player card.
    it('no longer offers the ambient background fill next to the shared web controls', () => {
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        expect(
            host.querySelector('[data-setting-id="web-player-shared-controls"]')
        ).not.toBeNull();
        expect(
            host.querySelector('[data-setting-id="player-ambient-mode"]')
        ).toBeNull();
        expect(
            host.querySelector('[formcontrolname="playerAmbientMode"]')
        ).toBeNull();
    });

    // 3B-GENERIQUE-SUPPRIMER (Hugo, 3 Dec 2026 at 18:00: « supprime tout ce
    // qui fait là pour passage générique »): no intro skip switch is left,
    // while the series autoplay switch beside it stays.
    it('shows no intro skip switch any more', () => {
        fixture.componentRef.setInput('form', createForm());
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(
            host.querySelector('[data-setting-id="auto-skip-intro"]')
        ).toBeNull();
        expect(
            host.querySelector('[data-test-id="toggle-auto-skip-intro"]')
        ).toBeNull();
        expect(
            host.querySelector('[formcontrolname="seriesAutoplay"]')
        ).not.toBeNull();
    });

    // C318 c (Hugo: the HTML5 player is the only built-in player): the
    // embedded MPV left the app, so no build offers its engine settings.
    it.each([VideoPlayer.Html5Player, VideoPlayer.MPV, VideoPlayer.VLC])(
        'offers no embedded MPV setting with %s, even in desktop builds',
        (player) => {
            fixture.componentRef.setInput('form', createForm(player));
            fixture.componentRef.setInput('isDesktop', true);
            fixture.detectChanges();

            expect(
                fixture.nativeElement.querySelector(
                    '[data-test-id^="embedded-mpv"]'
                )
            ).toBeNull();
        }
    );

    // C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la
    // supprimer »): the recordings left Aurora, so no build offers a folder
    // for them; the desktop card keeps its external playback bar.
    it('offers no recording folder, even in desktop builds', () => {
        fixture.componentRef.setInput('isDesktop', true);
        fixture.detectChanges();

        expect(
            queryByTestId('show-external-playback-bar-toggle')
        ).not.toBeNull();
        expect(queryByTestId('recording-folder-setting')).toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-setting-id="recording-folder"], #recordingFolder'
            )
        ).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain(
            'SETTINGS.RECORDING_FOLDER'
        );
    });

    it.each([VideoPlayer.Html5Player, VideoPlayer.Html5Player])(
        'offers the fullscreen channel panel toggle for web player %s with shared controls',
        (player) => {
            const form = createForm(player);
            form.get('webPlayerSharedControls')?.setValue(true);
            fixture.componentRef.setInput('form', form);
            fixture.detectChanges();

            expect(
                queryByTestId('fullscreen-channel-panel-setting')
            ).not.toBeNull();
        }
    );

    it('hides the fullscreen channel panel toggle for a web player on the legacy vendor chrome', () => {
        // The vendor chrome fullscreens the engine's own element, outside
        // which the panel cannot render, so the toggle would do nothing.
        const form = createForm(VideoPlayer.Html5Player);
        form.get('webPlayerSharedControls')?.setValue(false);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();

        expect(queryByTestId('fullscreen-channel-panel-setting')).toBeNull();
        expect(queryByTestId('player-up-next-card-setting')).toBeNull();
    });
});

function createForm(player = VideoPlayer.Html5Player): FormGroup {
    return new FormGroup({
        player: new FormControl(player),
        webPlayerSharedControls: new FormControl(false),
        playerAmbientMode: new FormControl(false),
        detailTrailerBackdrop: new FormControl(false),
        showCaptions: new FormControl(false),
        playerUpNextRail: new FormControl(true),
        seriesAutoplay: new FormControl(true),
        playerUpNextCard: new FormControl(true),
        fullscreenChannelPanel: new FormControl(true),
        streamFormat: new FormControl(StreamFormat.AutoStreamFormat),
        openStreamOnDoubleClick: new FormControl(false),
        showExternalPlaybackBar: new FormControl(true),
        mpvPlayerPath: new FormControl(''),
        mpvPlayerArguments: new FormControl(''),
        mpvReuseInstance: new FormControl(false),
        vlcPlayerPath: new FormControl(''),
        vlcPlayerArguments: new FormControl(''),
        vlcReuseInstance: new FormControl(false),
        vodAutoFailover: new FormControl(false),
        preferredAudioLanguage: new FormControl(''),
        preferredSubtitleLanguage: new FormControl(''),
    });
}
