import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { TestBed } from '@angular/core/testing';
import { FormControl, FormGroup } from '@angular/forms';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { StreamFormat, VideoPlayer } from '@iptvnator/shared/interfaces';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { SettingsPlaybackSectionComponent } from './settings-playback-section.component';

/**
 * Idea 36 (C105; Hugo, 22 Nov 2026 at 14:56): Settings → Playback offers a
 * preferred audio language and a preferred subtitle language, « None » until
 * picked; the players read them (`libs/ui/playback`, the fenêtre 4).
 */
describe('SettingsPlaybackSectionComponent — preferred track languages', () => {
    async function render(player = VideoPlayer.VideoJs) {
        await TestBed.configureTestingModule({
            imports: [
                SettingsPlaybackSectionComponent,
                TranslateModule.forRoot(),
            ],
            providers: [provideNoopAnimations()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            SETTINGS: { PREFERRED_LANGUAGE_NONE: 'Aucune' },
        });
        translate.setTranslation('en', {
            SETTINGS: { PREFERRED_LANGUAGE_NONE: 'None' },
        });
        translate.use('fr');
        const form = createForm(player);
        const fixture = TestBed.createComponent(
            SettingsPlaybackSectionComponent
        );
        fixture.componentRef.setInput('form', form);
        fixture.componentRef.setInput('players', []);
        fixture.componentRef.setInput('streamFormatEnum', StreamFormat);
        fixture.detectChanges();
        const loader = TestbedHarnessEnvironment.loader(fixture);
        const select = (id: string) =>
            loader.getHarness(
                MatSelectHarness.with({ selector: `[data-test-id="${id}"]` })
            );
        const labels = async (id: string) => {
            const harness = await select(id);
            await harness.open();
            const options = await harness.getOptions();
            const texts = await Promise.all(options.map((o) => o.getText()));
            await harness.close();
            return texts;
        };
        return { fixture, form, translate, select, labels };
    }

    it('shows both rows in their own card, « None » chosen', async () => {
        const { fixture, select } = await render();
        const card = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="track-languages-card"]'
        );

        expect(
            card?.querySelector(
                '[data-setting-id="preferred-audio-language"] [data-test-id="select-preferred-audio-language"]'
            )
        ).not.toBeNull();
        expect(
            card?.querySelector(
                '[data-setting-id="preferred-subtitle-language"] [data-test-id="select-preferred-subtitle-language"]'
            )
        ).not.toBeNull();
        expect(
            await (
                await select('select-preferred-audio-language')
            ).getValueText()
        ).toBe('Aucune');
        expect(
            await (
                await select('select-preferred-subtitle-language')
            ).getValueText()
        ).toBe('Aucune');
    });

    it('offers « None » then the 15 languages, named in the app language', async () => {
        const { fixture, translate, labels } = await render();

        const french = await labels('select-preferred-audio-language');
        expect(french).toHaveLength(16);
        expect(french.slice(0, 4)).toEqual([
            'Aucune',
            'Français',
            'Anglais',
            'Espagnol',
        ]);

        translate.use('en');
        fixture.detectChanges();
        const english = await labels('select-preferred-subtitle-language');
        expect(english.slice(0, 3)).toEqual(['None', 'French', 'English']);
    });

    it('writes the picked codes into the form', async () => {
        const { form, select } = await render();

        await (
            await select('select-preferred-audio-language')
        ).clickOptions({ text: 'Anglais' });
        await (
            await select('select-preferred-subtitle-language')
        ).clickOptions({ text: 'Français' });

        expect(form.value.preferredAudioLanguage).toBe('en');
        expect(form.value.preferredSubtitleLanguage).toBe('fr');
    });

    it.each([VideoPlayer.MPV, VideoPlayer.VLC, VideoPlayer.EmbeddedMpv])(
        'stays offered with %s',
        async (player) => {
            const { fixture } = await render(player);

            expect(
                (fixture.nativeElement as HTMLElement).querySelector(
                    '[data-test-id="track-languages-card"]'
                )
            ).not.toBeNull();
        }
    );
});

function createForm(player: VideoPlayer): FormGroup {
    return new FormGroup({
        player: new FormControl(player),
        webPlayerSharedControls: new FormControl(true),
        playerAmbientMode: new FormControl(false),
        detailTrailerBackdrop: new FormControl(false),
        showCaptions: new FormControl(false),
        playerUpNextRail: new FormControl(true),
        seriesAutoplay: new FormControl(true),
        autoSkipIntro: new FormControl(true),
        playerUpNextCard: new FormControl(true),
        fullscreenChannelPanel: new FormControl(true),
        streamFormat: new FormControl(StreamFormat.AutoStreamFormat),
        openStreamOnDoubleClick: new FormControl(false),
        showExternalPlaybackBar: new FormControl(true),
        embeddedMpvFrameCopy: new FormControl(false),
        embeddedMpvExtraOptions: new FormControl(''),
        embeddedMpvAutoReconnect: new FormControl(true),
        mpvPlayerPath: new FormControl(''),
        mpvPlayerArguments: new FormControl(''),
        mpvReuseInstance: new FormControl(false),
        vlcPlayerPath: new FormControl(''),
        vlcPlayerArguments: new FormControl(''),
        vlcReuseInstance: new FormControl(false),
        recordingFolder: new FormControl(''),
        vodAutoFailover: new FormControl(false),
        preferredAudioLanguage: new FormControl(''),
        preferredSubtitleLanguage: new FormControl(''),
    });
}
