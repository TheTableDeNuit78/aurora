import { ClipboardModule } from '@angular/cdk/clipboard';
import { signal } from '@angular/core';
import { DeferBlockBehavior, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    PLAYER_HELP_SUBTITLES,
    PLAYER_PREFERRED_LANGUAGES,
    PLAYER_TITLE_SOURCE,
} from '../player-controls';
import {
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
} from './web-player-view.spec-stubs';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';

async function createView(settings: Record<string, unknown>) {
    const { WebPlayerViewComponent } =
        await import('./web-player-view.component');
    await TestBed.configureTestingModule({
        deferBlockBehavior: DeferBlockBehavior.Playthrough,
        imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
        providers: [
            {
                provide: StorageMap,
                useValue: {
                    get: jest.fn(() => of({ player: VideoPlayer.Html5Player })),
                },
            },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { isElectron: false },
            },
            {
                provide: SettingsStore,
                useValue: {
                    webPlayerSharedControls: signal(true),
                    showCaptions: signal(false),
                    ...settings,
                },
            },
        ],
    })
        .overrideComponent(WebPlayerViewComponent, {
            set: {
                imports: [
                    StubFullscreenChannelPanelComponent,
                    StubHtmlVideoPlayerComponent,
                    PlaybackDiagnosticPanelComponent,
                    ClipboardModule,
                    MatButtonModule,
                    MatIconModule,
                    MatTooltipModule,
                    TranslateModule,
                ],
            },
        })
        .compileComponents();
    const fixture = TestBed.createComponent(WebPlayerViewComponent);
    fixture.componentRef.setInput('streamUrl', 'https://example.com/a.ts');
    return fixture;
}

// Idea 35 (CHOISIES.md:165-168): the shared controls under the player view
// remember their menus' choices per title; the view names the title.
describe('WebPlayerViewComponent — the title its controls remember', () => {
    it('gives its controls the session key of what plays', async () => {
        const fixture = await createView({});
        fixture.componentRef.setInput('playbackSessionKey', 'film-42');

        const source = fixture.debugElement.injector.get(PLAYER_TITLE_SOURCE);
        expect(source).toBe(fixture.componentInstance);
        expect(source.playbackSessionKey()).toBe('film-42');

        fixture.componentRef.setInput('playbackSessionKey', 'film-43');
        expect(source.playbackSessionKey()).toBe('film-43');
        fixture.destroy();
    });

    // Idea 36 (CHOISIES.md:169-172): with no choice of the title's own, its
    // controls start in the languages of the settings.
    it('gives its controls the preferred languages of the settings', async () => {
        const audio = signal('fr');
        const subtitles = signal('');
        const fixture = await createView({
            preferredAudioLanguage: audio,
            preferredSubtitleLanguage: subtitles,
        });

        const languages = fixture.debugElement.injector.get(
            PLAYER_PREFERRED_LANGUAGES
        );
        expect([languages.audio(), languages.subtitles()]).toEqual(['fr', '']);

        // Changed in the settings, followed at once.
        audio.set('en');
        subtitles.set('de');
        expect([languages.audio(), languages.subtitles()]).toEqual([
            'en',
            'de',
        ]);
        fixture.destroy();
    });

    // Idea 16: the subtitles that come by themselves.
    it('gives its controls the two switches and the language of the help subtitles', async () => {
        const muted = signal<boolean | undefined>(undefined);
        const back = signal<boolean | undefined>(undefined);
        const own = signal('');
        const fixture = await createView({
            subtitlesWhenMuted: muted,
            subtitlesAfterBack: back,
            preferredSubtitleLanguage: own,
            language: signal('fr'),
        });
        const help = fixture.debugElement.injector.get(PLAYER_HELP_SUBTITLES);
        const read = () => [
            help.whenMuted(),
            help.afterBack(),
            help.language(),
        ];

        // Never chosen: on, in the language of the app.
        expect(read()).toEqual([true, true, 'fr']);
        muted.set(false);
        own.set('de');
        expect(read()).toEqual([false, true, 'de']);
        back.set(false);
        muted.set(true);
        expect(read()).toEqual([true, false, 'de']);
        fixture.destroy();
    });
});
