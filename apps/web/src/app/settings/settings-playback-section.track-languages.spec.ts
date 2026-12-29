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
    async function render(player = VideoPlayer.Html5Player) {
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
            EMBEDDED_MPV: {
                PLAYER: {
                    ASPECT_DEFAULT: 'Entière',
                    ASPECT_FILLED: 'Remplie',
                    ASPECT_ENLARGED: 'Agrandie',
                },
            },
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

    // Idea 4: the same lists, for the picture format a title starts in.
    it('offers the format films, series and channels start in, each its own', async () => {
        const { fixture, form, select, labels } = await render();
        const card = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="picture-format-card"]'
        );
        const kinds = ['film', 'series', 'channel'];
        for (const kind of kinds) {
            const list = `select-${kind}-picture-format`;
            expect(
                card?.querySelector(
                    `[data-setting-id="${kind}-picture-format"] [data-test-id="${list}"]`
                )
            ).not.toBeNull();
            expect(await (await select(list)).getValueText()).toBe('Entière');
            // Nothing that distorts: those stay in the player's ⚙.
            expect(await labels(list)).toEqual([
                'Entière',
                'Remplie',
                'Agrandie',
            ]);
        }

        await (
            await select('select-film-picture-format')
        ).clickOptions({ text: 'Remplie' });
        await (
            await select('select-series-picture-format')
        ).clickOptions({ text: 'Agrandie' });
        const chosen = () =>
            kinds.map((kind) => form.value[`${kind}PictureFormat`]);
        expect(chosen()).toEqual(['cover', 'zoom', 'no']);
        await (
            await select('select-channel-picture-format')
        ).clickOptions({ text: 'Remplie' });
        expect(chosen()).toEqual(['cover', 'zoom', 'cover']);
    });
});

function createForm(player: VideoPlayer): FormGroup {
    return new FormGroup({
        player: new FormControl(player),
        webPlayerSharedControls: new FormControl(true),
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
