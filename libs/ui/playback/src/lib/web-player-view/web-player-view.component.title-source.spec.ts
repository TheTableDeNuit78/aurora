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
    PLAYER_INTRO_AUTO_SKIP,
    PLAYER_PREFERRED_LANGUAGES,
    PLAYER_TITLE_SOURCE,
} from '../player-controls';
import {
    StubArtPlayerComponent,
    StubEmbeddedMpvPlayerComponent,
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
    StubVjsPlayerComponent,
} from './web-player-view.spec-stubs';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';

jest.unstable_mockModule('video.js', () => ({
    default: jest.fn(),
}));
jest.unstable_mockModule('@yangkghjh/videojs-aspect-ratio-panel', () => ({}));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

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
                    get: jest.fn(() => of({ player: VideoPlayer.VideoJs })),
                },
            },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsManagedExternalPlayers: false },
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
                    StubArtPlayerComponent,
                    StubEmbeddedMpvPlayerComponent,
                    StubFullscreenChannelPanelComponent,
                    StubHtmlVideoPlayerComponent,
                    StubVjsPlayerComponent,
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

    // Idea 16 (CHOISIES.md:74-79): « Passer le générique tout seul », from
    // Réglages › Lecture, followed as it changes.
    it('tells its controls whether to skip a known opening by itself', async () => {
        const autoSkipIntro = signal(false);
        const fixture = await createView({ autoSkipIntro });

        const autoSkip = fixture.debugElement.injector.get(
            PLAYER_INTRO_AUTO_SKIP
        );
        expect(autoSkip()).toBe(false);
        autoSkipIntro.set(true);
        expect(autoSkip()).toBe(true);
        fixture.destroy();
    });

    it('skips a known opening by itself when the settings say nothing', async () => {
        const fixture = await createView({});

        expect(
            fixture.debugElement.injector.get(PLAYER_INTRO_AUTO_SKIP)()
        ).toBe(true);
        fixture.destroy();
    });
});
