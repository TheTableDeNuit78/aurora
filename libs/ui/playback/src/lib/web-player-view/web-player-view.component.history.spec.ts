import {
    ComponentFixture,
    DeferBlockBehavior,
    TestBed,
} from '@angular/core/testing';
import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslateModule } from '@ngx-translate/core';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
} from '@iptvnator/playback/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import {
    STORE_KEY,
    VideoPlayer,
    type ExternalPlayerSession,
} from '@iptvnator/shared/interfaces';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { of } from 'rxjs';
import {
    StubArtPlayerComponent,
    StubEmbeddedMpvPlayerComponent,
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
    StubVjsPlayerComponent,
} from './web-player-view.spec-stubs';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import { PlayingStreamsService } from './playing-streams.service';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';

jest.unstable_mockModule('video.js', () => ({ default: jest.fn() }));
jest.unstable_mockModule('@yangkghjh/videojs-aspect-ratio-panel', () => ({}));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

describe('WebPlayerViewComponent playback history', () => {
    let WebPlayerViewComponent: typeof import('./web-player-view.component').WebPlayerViewComponent;
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    let gate: PlaybackHistoryGate;

    beforeAll(async () => {
        ({ WebPlayerViewComponent } =
            await import('./web-player-view.component'));
    });

    beforeEach(async () => {
        const externalSession = signal<ExternalPlayerSession | null>(null);
        await TestBed.configureTestingModule({
            deferBlockBehavior: DeferBlockBehavior.Playthrough,
            imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: StorageMap,
                    useValue: {
                        get: (key: string) =>
                            of(
                                key === STORE_KEY.Settings
                                    ? { player: VideoPlayer.VideoJs }
                                    : undefined
                            ),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsManagedExternalPlayers: true },
                },
                {
                    provide: ElectronStreamHeadersService,
                    useValue: { apply: () => null, clear: jest.fn() },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showCaptions: () => false,
                        webPlayerSharedControls: () => false,
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession: externalSession,
                        visibleSession: externalSession,
                        dismissActiveSession: jest.fn(),
                        closeSession: jest.fn(),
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
                    ],
                    // The diagnostic panel itself is not under test here.
                    schemas: [CUSTOM_ELEMENTS_SCHEMA],
                },
            })
            .compileComponents();

        gate = TestBed.inject(PlaybackHistoryGate);
        fixture = TestBed.createComponent(WebPlayerViewComponent);
        fixture.componentRef.setInput('streamUrl', 'https://example.com/a');
        fixture.componentRef.setInput('title', 'Channel A');
        fixture.componentRef.setInput('playbackSessionKey', 'live:p1:a');
        await render();
    });

    afterEach(() => fixture.destroy());

    it('records a channel once its stream has played for two seconds', () => {
        const commit = jest.fn();
        gate.defer({ sessionKey: 'live:p1:a' }, commit);

        playTo(0, 1);
        expect(commit).not.toHaveBeenCalled();

        playTo(2);
        expect(commit).toHaveBeenCalledTimes(1);
    });

    it('confirms by stream URL for writers that only know the link', () => {
        const commit = jest.fn();
        gate.defer({ streamUrls: ['https://example.com/a'] }, commit);

        playTo(0, 1, 2);

        expect(commit).toHaveBeenCalledTimes(1);
    });

    it('does not record a channel whose stream fails before playing', () => {
        const commit = jest.fn();
        gate.defer({ sessionKey: 'live:p1:a' }, commit);

        playTo(0);
        vjs().playbackIssue.emit({
            code: PlaybackDiagnosticCode.MediaDecodeError,
            source: PlaybackDiagnosticSource.Vhs,
            sourceUrl: 'https://example.com/a',
            container: 'm3u8',
            mimeType: 'application/x-mpegURL',
            player: 'videojs',
            audioCodecs: [],
            videoCodecs: [],
        });
        fixture.detectChanges();

        expect(commit).not.toHaveBeenCalled();
    });

    it('does not count seeks of paused media as watched time', () => {
        const commit = jest.fn();
        gate.defer({ sessionKey: 'live:p1:a' }, commit);

        [0, 1, 2, 3].forEach((currentTime) =>
            vjs().timeUpdate.emit({ currentTime, duration: 0, playing: false })
        );

        expect(commit).not.toHaveBeenCalled();
    });

    it('does not credit the next channel with the previous one', async () => {
        const next = jest.fn();
        playTo(0, 1.5);

        fixture.componentRef.setInput('streamUrl', 'https://example.com/b');
        fixture.componentRef.setInput('playbackSessionKey', 'live:p1:b');
        gate.defer({ sessionKey: 'live:p1:b' }, next);
        await render();
        playTo(0, 0.5);

        expect(next).not.toHaveBeenCalled();

        playTo(1, 2);
        expect(next).toHaveBeenCalledTimes(1);
    });

    // Hugo, 19 Nov 2026 at 14:29: watched two seconds, skipped far, closed —
    // Home's « Reprendre » must show it, as the detail page does.
    it('records a film or an episode skipped ahead after it has played', async () => {
        const commit = jest.fn();
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/a',
            isLive: false,
            contentInfo: {
                playlistId: 'p1',
                contentXtreamId: 9,
                contentType: 'episode',
            },
        });
        await render();
        gate.defer({ streamUrls: ['https://example.com/a'] }, commit);

        playTo(0, 0.5, 1);
        expect(commit).not.toHaveBeenCalled();

        vjs().timeUpdate.emit({
            currentTime: 1500,
            duration: 2848,
            playing: false,
        });
        expect(commit).toHaveBeenCalledTimes(1);
    });

    it('still waits two seconds for a channel skipped ahead', () => {
        const commit = jest.fn();
        gate.defer({ sessionKey: 'live:p1:a' }, commit);

        playTo(0, 0.5, 1, 1500);

        expect(commit).not.toHaveBeenCalled();
    });

    // « Compte plein » (20 Nov 2026): the check before a start must know the
    // stream this view reads, and the one it gave back a moment ago.
    it('notes its stream for the account check, and gives it back on change and close', async () => {
        const streams = TestBed.inject(PlayingStreamsService);
        expect(streams.playingUrls()).toEqual(['https://example.com/a']);
        expect(streams.stoppedWithin(60_000, Date.now())).toEqual([]);

        fixture.componentRef.setInput('streamUrl', 'https://example.com/b');
        await render();
        expect(streams.playingUrls()).toEqual(['https://example.com/b']);
        expect(streams.stoppedWithin(60_000, Date.now())).toEqual([
            'https://example.com/a',
        ]);

        fixture.destroy();
        expect(streams.playingUrls()).toEqual([]);
        expect(streams.stoppedWithin(60_000, Date.now())).toEqual([
            'https://example.com/a',
            'https://example.com/b',
        ]);
    });

    async function render(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    function playTo(...positions: number[]): void {
        positions.forEach((currentTime) =>
            vjs().timeUpdate.emit({ currentTime, duration: 0 })
        );
    }

    function vjs(): StubVjsPlayerComponent {
        return fixture.debugElement.query(By.directive(StubVjsPlayerComponent))
            .componentInstance as StubVjsPlayerComponent;
    }
});
