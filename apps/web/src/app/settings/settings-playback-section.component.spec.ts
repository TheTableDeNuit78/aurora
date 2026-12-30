import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { StreamFormat, VideoPlayer } from '@iptvnator/shared/interfaces';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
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
    // The MPV/VLC settings left the form too (3R-LECTEURS-P18F-2-3).
    it('offers no player choice nor MPV/VLC row, and keeps the shared controls', () => {
        const form = createForm();
        fixture.componentRef.setInput('form', form);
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
        // The hidden player value stays as saved: nothing staged.
        expect(form.getRawValue().player).toBe(VideoPlayer.Html5Player);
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

    it('shows shared web controls', () => {
        fixture.detectChanges();

        expect(
            queryByTestId('web-player-shared-controls-setting')
        ).not.toBeNull();
    });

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
    it('offers no embedded MPV setting', () => {
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id^="embedded-mpv"]'
            )
        ).toBeNull();
    });

    // C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la
    // supprimer »): the recordings left Aurora, so no build offers a folder
    // for them.
    it('offers no recording folder', () => {
        fixture.detectChanges();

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

    // 3R-LECTEURS-P18F-2-3 (MPV and VLC leave the app): the « now playing
    // footer » switch only showed the MPV/VLC status bar at the bottom of the
    // workspace, and was the Desktop card's only row: both are gone.
    it('offers no now-playing footer switch nor Desktop card', () => {
        fixture.detectChanges();

        expect(queryByTestId('show-external-playback-bar-toggle')).toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-setting-id="show-external-playback-bar"]'
            )
        ).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain(
            'SETTINGS.CARD_DESKTOP'
        );
    });

    it('offers the fullscreen channel panel toggle with shared controls', () => {
        const form = createForm();
        form.get('webPlayerSharedControls')?.setValue(true);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();

        expect(
            queryByTestId('fullscreen-channel-panel-setting')
        ).not.toBeNull();
    });

    // 3R-TEL-REGLAGES-MOTS-SOURIS-F1: a phone has no mouse nor C key. Idea 16:
    // nor a sound button in the player. 4.54: nor room for the episode rail.
    it('says how the fullscreen list opens: the mouse on the PC, the finger on a phone', () => {
        const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
        const said = (phone: boolean) => {
            Object.defineProperty(globalThis, 'matchMedia', {
                configurable: true,
                value: (query: string) => ({
                    matches: phone && query === TOUCH_PHONE_MEDIA,
                    addEventListener: jest.fn(),
                    removeEventListener: jest.fn(),
                }),
            });
            const form = createForm();
            form.get('webPlayerSharedControls')?.setValue(true);
            const own = TestBed.createComponent(
                SettingsPlaybackSectionComponent
            );
            own.componentRef.setInput('form', form);
            own.componentRef.setInput('streamFormatEnum', StreamFormat);
            own.detectChanges();
            const page = own.nativeElement as HTMLElement;
            const text = page
                .querySelector('[data-setting-id="fullscreen-channel-panel"] p')
                ?.textContent?.trim();
            const help = Array.from(
                page.querySelectorAll(
                    '[data-setting-id^="subtitles-"], [data-setting-id^="player-up-next-"]'
                ),
                (row) => row.getAttribute('data-setting-id')
            );
            own.destroy();
            return [text, ...help];
        };
        try {
            expect(said(true)).toEqual([
                'SETTINGS.FULLSCREEN_CHANNEL_PANEL_DESCRIPTION_PHONE',
                'subtitles-after-back',
                'player-up-next-card',
            ]);
            expect(said(false)).toEqual([
                'SETTINGS.FULLSCREEN_CHANNEL_PANEL_DESCRIPTION',
                'subtitles-when-muted',
                'subtitles-after-back',
                'player-up-next-rail',
                'player-up-next-card',
            ]);
        } finally {
            if (kept) Object.defineProperty(globalThis, 'matchMedia', kept);
            else delete (globalThis as Partial<typeof globalThis>).matchMedia;
        }
    });

    it('hides the fullscreen channel panel toggle for a web player on the legacy vendor chrome', () => {
        // The vendor chrome fullscreens the engine's own element, outside
        // which the panel cannot render, so the toggle would do nothing.
        const form = createForm(VideoPlayer.Html5Player);
        form.get('webPlayerSharedControls')?.setValue(false);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();

        expect(queryByTestId('fullscreen-channel-panel-setting')).toBeNull();
        expect(queryByTestId('player-up-next-card-setting')).toBeNull();
        expect(queryByTestId('subtitles-when-muted-setting')).toBeNull();
        expect(queryByTestId('subtitles-after-back-setting')).toBeNull();
    });

    // Idea 16: each switch drives its own setting.
    it('turns each of the help subtitles off on its own', () => {
        const form = createForm();
        form.controls['webPlayerSharedControls'].setValue(true);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();
        const click = (id: string) =>
            queryByTestId(`${id}-toggle`)
                ?.querySelector<HTMLButtonElement>('button[role="switch"]')
                ?.click();

        click('subtitles-when-muted');
        expect(form.value).toMatchObject({
            subtitlesWhenMuted: false,
            subtitlesAfterBack: true,
        });
        click('subtitles-when-muted');
        click('subtitles-after-back');
        expect(form.value).toMatchObject({
            subtitlesWhenMuted: true,
            subtitlesAfterBack: false,
        });
    });
});

function createForm(player = VideoPlayer.Html5Player): FormGroup {
    return new FormGroup({
        player: new FormControl(player),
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
