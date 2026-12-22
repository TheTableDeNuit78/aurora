import { ClipboardModule } from '@angular/cdk/clipboard';
import {
    ComponentFixture,
    DeferBlockBehavior,
    TestBed,
} from '@angular/core/testing';
import { signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslateModule } from '@ngx-translate/core';
import {
    classifyMpegTsPlaybackIssue,
    createMpegTsPlaybackEvidence,
    createPlaybackSourceMetadata,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    type ExternalPlayerSession,
    STORE_KEY,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { VodSourceRowComponent } from '@iptvnator/ui/components';
import { of } from 'rxjs';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import {
    StubArtPlayerComponent,
    StubEmbeddedMpvPlayerComponent,
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
    StubVjsPlayerComponent,
} from './web-player-view.spec-stubs';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';

jest.unstable_mockModule('video.js', () => ({ default: jest.fn() }));
jest.unstable_mockModule('@yangkghjh/videojs-aspect-ratio-panel', () => ({}));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

/**
 * Idea 37 (CHOISIES.md:173-176): when the network comes back, the player
 * restarts at once what the cut broke — the old app's « retour du réseau »
 * (PlayerHost.tsx:1457-1465), which Hugo saw not restart on 23 Oct 2026
 * (D692). Only what the cut broke: a network failure no server answered, or
 * a live stream that stopped; never a film that simply ended, a server that
 * answered (404, busy), nor playback that goes on.
 */
describe('WebPlayerViewComponent: the network that comes back (idea 37)', () => {
    let WebPlayerViewComponent: typeof import('./web-player-view.component').WebPlayerViewComponent;
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    let component: WebPlayerViewComponentInstance;
    const storage = {
        get: jest.fn((key: string) =>
            of(
                key === STORE_KEY.Settings
                    ? { player: VideoPlayer.VideoJs }
                    : undefined
            )
        ),
    };

    beforeAll(async () => {
        ({ WebPlayerViewComponent } =
            await import('./web-player-view.component'));
    });

    beforeEach(async () => {
        const session = signal<ExternalPlayerSession | null>(null);
        await TestBed.configureTestingModule({
            deferBlockBehavior: DeferBlockBehavior.Playthrough,
            imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
            providers: [
                { provide: StorageMap, useValue: storage },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsManagedExternalPlayers: true },
                },
                {
                    provide: ElectronStreamHeadersService,
                    useValue: { apply: jest.fn(() => null), clear: jest.fn() },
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
                        activeSession: session,
                        visibleSession: session,
                        dismissActiveSession: jest.fn(),
                        closeSession: jest.fn(),
                    },
                },
            ],
        })
            .overrideComponent(WebPlayerViewComponent, {
                set: {
                    imports: [
                        ClipboardModule,
                        MatButtonModule,
                        MatIconModule,
                        MatTooltipModule,
                        PlaybackDiagnosticPanelComponent,
                        StubArtPlayerComponent,
                        StubEmbeddedMpvPlayerComponent,
                        StubFullscreenChannelPanelComponent,
                        StubHtmlVideoPlayerComponent,
                        StubVjsPlayerComponent,
                        TranslateModule,
                        VodSourceRowComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(WebPlayerViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput(
            'streamUrl',
            'https://example.com/live.m3u8'
        );
        fixture.componentRef.setInput('title', 'Network stream');
        fixture.componentRef.setInput('playbackSessionKey', 'content-a');
    });

    afterEach(() => fixture.destroy());

    it('restarts a network failure no server answered, once', async () => {
        await render();
        vjs().playbackIssue.emit(networkIssue());
        fixture.detectChanges();

        await networkReturns();
        expect(reloads()).toBe(1);
        expect(component.visiblePlaybackDiagnostic()).toBeNull();

        // The retry under way: another « online » does not start a second.
        await networkReturns();
        expect(reloads()).toBe(1);
    });

    // 9b: mpegts.js reports a cut mid-way as an early EOF; it was taken for a
    // decode failure, and the network coming back left it on its panel.
    it('restarts a stream the cut broke mid-way (mpegts early EOF)', async () => {
        await render();
        vjs().playbackIssue.emit(cutMidWay());
        fixture.detectChanges();

        await networkReturns();
        expect(reloads()).toBe(1);
        expect(component.visiblePlaybackDiagnostic()).toBeNull();
    });

    it.each([404, 500, 512])(
        'leaves a failure the server answered (HTTP %s) to « Réessayer »',
        async (status) => {
            await render();
            vjs().playbackIssue.emit({ ...networkIssue(), httpStatus: status });
            fixture.detectChanges();

            await networkReturns();
            expect(reloads()).toBe(0);
            expect(component.visiblePlaybackDiagnostic()).not.toBeNull();
        }
    );

    it('leaves a failure that is not the network to its panel', async () => {
        await render();
        vjs().playbackIssue.emit({
            ...networkIssue(),
            code: PlaybackDiagnosticCode.MediaDecodeError,
        });
        fixture.detectChanges();

        await networkReturns();
        expect(reloads()).toBe(0);
    });

    it('leaves playback that goes on alone', async () => {
        await render();

        await networkReturns();
        expect(reloads()).toBe(0);
    });

    it('restarts a live stream the cut stopped', async () => {
        setPlayback(true);
        await render();
        component.handleActivityEnded(component.renderedApplications()[0]);

        await networkReturns();
        expect(reloads()).toBe(1);
    });

    it('never restarts a film that simply ended', async () => {
        setPlayback(false);
        await render();
        component.handleActivityEnded(component.renderedApplications()[0]);

        await networkReturns();
        expect(reloads()).toBe(0);
    });

    it('stops listening once the view is gone', async () => {
        await render();
        vjs().playbackIssue.emit(networkIssue());
        fixture.detectChanges();
        const retry = jest.spyOn(component, 'retryFailedPlayback');
        fixture.destroy();

        window.dispatchEvent(new Event('online'));
        expect(retry).not.toHaveBeenCalled();
    });

    async function render(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    async function networkReturns(): Promise<void> {
        window.dispatchEvent(new Event('online'));
        await render();
    }

    function setPlayback(isLive: boolean): void {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/live.m3u8',
            title: 'Network stream',
            isLive,
        });
    }

    function vjs(): StubVjsPlayerComponent {
        return fixture.debugElement.query(By.directive(StubVjsPlayerComponent))
            .componentInstance as StubVjsPlayerComponent;
    }

    function reloads(): number {
        return (vjs().options() as { reloadToken?: number }).reloadToken ?? 0;
    }
});

/** A live .ts stream cut while it played, as mpegts.js reports it, through
 * the app's own classification. */
function cutMidWay(): PlaybackDiagnostic {
    return classifyMpegTsPlaybackIssue(
        createMpegTsPlaybackEvidence('NetworkError', 'UnrecoverableEarlyEof', {
            msg: 'Fetch stream meet Early-EOF',
        }),
        createPlaybackSourceMetadata({
            url: 'https://example.com/live/1001.ts',
            mimeType: 'video/mp2t',
            player: 'videojs',
        })
    );
}

/** A failure the provider never answered: the cut, as hls.js and mpegts.js
 * report it offline — no HTTP status. */
function networkIssue(): PlaybackDiagnostic {
    return {
        code: PlaybackDiagnosticCode.NetworkError,
        source: PlaybackDiagnosticSource.Vhs,
        sourceUrl: 'https://example.com/live.m3u8',
        container: 'm3u8',
        mimeType: 'application/x-mpegURL',
        player: 'videojs',
        audioCodecs: [],
        videoCodecs: [],
    };
}
