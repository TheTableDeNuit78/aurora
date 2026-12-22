import { ClipboardModule } from '@angular/cdk/clipboard';
import { signal } from '@angular/core';
import {
    ComponentFixture,
    DeferBlockBehavior,
    TestBed,
} from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import {
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { PLAYER_RESUME_OFFER } from '../player-controls';
import {
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
} from './web-player-view.spec-stubs';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';

const FILM: ResolvedPortalPlayback = {
    streamUrl: 'https://example.com/film.mp4',
    title: 'Film',
    isLive: false,
};

// C143 a (Hugo, 25 nov. 2026 à 16:22): the player view decides, once per
// playback, whether its controls offer « Recommencer depuis le début ».
describe('WebPlayerViewComponent — « Recommencer depuis le début » (C143 a)', () => {
    let fixture: ComponentFixture<unknown> | undefined;

    async function createView(
        sessionKey: string,
        startTime: number,
        playback: ResolvedPortalPlayback | null = FILM
    ) {
        const { WebPlayerViewComponent } =
            await import('./web-player-view.component');
        await TestBed.configureTestingModule({
            deferBlockBehavior: DeferBlockBehavior.Playthrough,
            imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: StorageMap,
                    useValue: {
                        get: jest.fn(() =>
                            of({ player: VideoPlayer.Html5Player })
                        ),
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
        const view = TestBed.createComponent(WebPlayerViewComponent);
        fixture = view;
        view.componentRef.setInput(
            'streamUrl',
            playback?.streamUrl ?? 'https://example.com/a.ts'
        );
        view.componentRef.setInput('playbackSessionKey', sessionKey);
        view.componentRef.setInput('startTime', startTime);
        view.componentRef.setInput('playback', playback);
        view.detectChanges();
        // Made when the first engine's controls ask for it (none here), it
        // decides on the next check, as in the app's same tick.
        const offer = view.debugElement.injector.get(PLAYER_RESUME_OFFER);
        view.detectChanges();
        const send = (key: string, start: number) => {
            view.componentRef.setInput('playbackSessionKey', key);
            view.componentRef.setInput('startTime', start);
            view.detectChanges();
        };
        return { offer, send };
    }

    afterEach(() => {
        fixture?.destroy();
        fixture = undefined;
        TestBed.resetTestingModule();
        jest.useRealTimers();
    });

    it('offers it when the host resumes a film past 10 s', async () => {
        const { offer } = await createView('film-42', 5025);
        expect(offer.position()).toBe(5025);
    });

    it('offers nothing at 10 s or less, like the old player', async () => {
        const { offer, send } = await createView('film-42', 10);
        expect(offer.position()).toBeNull();
        send('film-43', 0);
        expect(offer.position()).toBeNull();
    });

    it('offers nothing on a live channel', async () => {
        const { offer } = await createView('live-7', 300, {
            ...FILM,
            isLive: true,
        });
        expect(offer.position()).toBeNull();
    });

    // D313 of the old player: a playback re-sent by its host (a recovery, a
    // source switch, the same title again) re-decided the resume.
    it('decides once per playback, whatever its host re-sends', async () => {
        const { offer, send } = await createView('film-42', 5025);
        send('film-42', 0);
        expect(offer.position()).toBe(5025);

        offer.dismiss();
        send('film-42', 600);
        expect(offer.position()).toBeNull();
    });

    it('decides again for the next playback', async () => {
        const { offer, send } = await createView('film-42', 5025);
        send('episode-2', 5);
        expect(offer.position()).toBeNull();
        send('episode-3', 600);
        expect(offer.position()).toBe(600);
    });

    it('stays 10 s once shown, however long the stream took to load', async () => {
        jest.useFakeTimers();
        const { offer } = await createView('film-42', 5025);
        jest.advanceTimersByTime(60_000);
        expect(offer.position()).toBe(5025);

        offer.shown();
        jest.advanceTimersByTime(9_999);
        expect(offer.position()).toBe(5025);
        // Shown again (remounted controls): the 10 s run on, not anew.
        offer.shown();
        jest.advanceTimersByTime(1);
        expect(offer.position()).toBeNull();
    });

    it('holds what is left of its 10 s while hidden, and starts again for the next playback', async () => {
        jest.useFakeTimers();
        const { offer, send } = await createView('film-42', 5025);
        offer.shown();
        jest.advanceTimersByTime(4_000);
        offer.hidden();
        offer.hidden();
        jest.advanceTimersByTime(60_000);
        expect(offer.position()).toBe(5025);

        offer.shown();
        jest.advanceTimersByTime(5_999);
        expect(offer.position()).toBe(5025);
        jest.advanceTimersByTime(1);
        expect(offer.position()).toBeNull();

        // The next playback has its own 10 s.
        send('film-43', 600);
        offer.shown();
        jest.advanceTimersByTime(9_999);
        expect(offer.position()).toBe(600);
        jest.advanceTimersByTime(1);
        expect(offer.position()).toBeNull();
    });
});
