import { ClipboardModule } from '@angular/cdk/clipboard';
import {
    ComponentFixture,
    DeferBlockBehavior,
    TestBed,
} from '@angular/core/testing';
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
import { STORE_KEY, VideoPlayer } from '@iptvnator/shared/interfaces';
import { VodSourceRowComponent } from '@iptvnator/ui/components';
import { of } from 'rxjs';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import {
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
} from './web-player-view.spec-stubs';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';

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
                    ? { player: VideoPlayer.Html5Player }
                    : undefined
            )
        ),
    };

    beforeAll(async () => {
        ({ WebPlayerViewComponent } =
            await import('./web-player-view.component'));
    });

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            deferBlockBehavior: DeferBlockBehavior.Playthrough,
            imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
            providers: [
                { provide: StorageMap, useValue: storage },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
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
                        StubFullscreenChannelPanelComponent,
                        StubHtmlVideoPlayerComponent,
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

    afterEach(() => {
        fixture.destroy();
        jest.restoreAllMocks();
    });

    it('restarts a network failure no server answered, once', async () => {
        await render();
        player().playbackIssue.emit(networkIssue());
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
        player().playbackIssue.emit(cutMidWay());
        fixture.detectChanges();

        await networkReturns();
        expect(reloads()).toBe(1);
        expect(component.visiblePlaybackDiagnostic()).toBeNull();
    });

    it.each([404, 500, 512])(
        'leaves a failure the server answered (HTTP %s) to « Réessayer »',
        async (status) => {
            await render();
            player().playbackIssue.emit({
                ...networkIssue(),
                httpStatus: status,
            });
            fixture.detectChanges();

            await networkReturns();
            expect(reloads()).toBe(0);
            expect(component.visiblePlaybackDiagnostic()).not.toBeNull();
        }
    );

    it('leaves a failure that is not the network to its panel', async () => {
        await render();
        player().playbackIssue.emit({
            ...networkIssue(),
            code: PlaybackDiagnosticCode.MediaDecodeError,
        });
        fixture.detectChanges();

        await networkReturns();
        expect(reloads()).toBe(0);
    });

    // Hugo, 20 Dec 2026 at 16:19 (case 380): a film started without a
    // network fails as a format nobody reads, and the network coming back
    // left it there, though its panel says the playback starts again.
    it('restarts a film started without a network, whatever its failure is called', async () => {
        setPlayback(false);
        await render();
        const device = deviceOffline();
        player().playbackIssue.emit(formatIssue());
        fixture.detectChanges();

        device.back();
        await networkReturns();
        expect(reloads()).toBe(1);
        expect(component.visiblePlaybackDiagnostic()).toBeNull();
    });

    it('leaves a format nobody reads, with a network, to its panel', async () => {
        setPlayback(false);
        await render();
        player().playbackIssue.emit(formatIssue());
        fixture.detectChanges();

        await networkReturns();
        expect(reloads()).toBe(0);
    });

    it.each([
        [
            'a picture nobody decodes',
            { code: PlaybackDiagnosticCode.MediaDecodeError },
        ],
        ['a file of the disk', { sourceUrl: 'file:///D:/film.mkv' }],
        ['an answer of the server', { httpStatus: 404 }],
    ])('leaves %s to its panel, even without a network', async (_, change) => {
        setPlayback(false);
        await render();
        const device = deviceOffline();
        player().playbackIssue.emit({ ...formatIssue(), ...change });
        fixture.detectChanges();

        device.back();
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
        player().playbackIssue.emit(networkIssue());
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

    /** The device without a network, then with it again. */
    function deviceOffline(): { back: () => void } {
        const onLine = jest
            .spyOn(window.navigator, 'onLine', 'get')
            .mockReturnValue(false);
        window.dispatchEvent(new Event('offline'));
        return { back: () => void onLine.mockReturnValue(true) };
    }

    /** A film's <video> that could not open its address. */
    function formatIssue(): PlaybackDiagnostic {
        return {
            ...networkIssue(),
            code: PlaybackDiagnosticCode.UnsupportedContainer,
            source: PlaybackDiagnosticSource.Native,
            sourceUrl: 'https://example.com/movie/u/p/42.mp4',
            container: 'mp4',
            mimeType: 'video/mp4',
        };
    }

    function setPlayback(isLive: boolean): void {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/live.m3u8',
            title: 'Network stream',
            isLive,
        });
    }

    function player(): StubHtmlVideoPlayerComponent {
        return fixture.debugElement.query(
            By.directive(StubHtmlVideoPlayerComponent)
        ).componentInstance as StubHtmlVideoPlayerComponent;
    }

    function reloads(): number {
        return component.reloadToken();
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
            player: 'html5',
        })
    );
}

/** A failure the provider never answered: the cut, as hls.js and mpegts.js
 * report it offline — no HTTP status. */
function networkIssue(): PlaybackDiagnostic {
    return {
        code: PlaybackDiagnosticCode.NetworkError,
        source: PlaybackDiagnosticSource.Hls,
        sourceUrl: 'https://example.com/live.m3u8',
        container: 'm3u8',
        mimeType: 'application/x-mpegURL',
        player: 'html5',
        audioCodecs: [],
        videoCodecs: [],
    };
}
