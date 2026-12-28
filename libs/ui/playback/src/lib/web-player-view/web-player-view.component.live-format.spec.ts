import { ClipboardModule } from '@angular/cdk/clipboard';
import {
    ComponentFixture,
    DeferBlockBehavior,
    TestBed,
} from '@angular/core/testing';
import { DestroyRef } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslateModule } from '@ngx-translate/core';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { STORE_KEY, VideoPlayer } from '@iptvnator/shared/interfaces';
import { VodSourceRowComponent } from '@iptvnator/ui/components';
import { of } from 'rxjs';
import { forgetSoundlessFilms } from '../html-video-player/html-video-audio-relay-sound';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import {
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
} from './web-player-view.spec-stubs';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';

const MUTE = { mute: true, relayed: true, black: false };

describe('WebPlayerViewComponent live format integration', () => {
    let WebPlayerViewComponent: typeof import('./web-player-view.component').WebPlayerViewComponent;
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    let component: WebPlayerViewComponentInstance;
    const storedSettings = { player: VideoPlayer.Html5Player };
    const storage = {
        get: jest.fn((key: string) =>
            of(key === STORE_KEY.Settings ? storedSettings : undefined)
        ),
    };
    let runtime: { isElectron: boolean };
    let holdHeaderHandoff: boolean;
    let headerResolvers: Array<(stillCurrent: boolean) => void>;
    let headerRejectors: Array<(reason?: unknown) => void>;
    const streamHeaders = {
        apply: jest.fn(
            () =>
                (holdHeaderHandoff
                    ? new Promise<boolean>((resolve, reject) => {
                          headerResolvers.push(resolve);
                          headerRejectors.push(reject);
                      })
                    : null) as Promise<boolean> | null
        ),
        clear: jest.fn(),
    };

    beforeAll(async () => {
        ({ WebPlayerViewComponent } =
            await import('./web-player-view.component'));
    });

    beforeEach(async () => {
        runtime = { isElectron: true };
        holdHeaderHandoff = false;
        headerResolvers = [];
        headerRejectors = [];
        streamHeaders.apply.mockClear();
        streamHeaders.clear.mockClear();
        await TestBed.configureTestingModule({
            deferBlockBehavior: DeferBlockBehavior.Playthrough,
            imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
            providers: [
                { provide: StorageMap, useValue: storage },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                {
                    provide: ElectronStreamHeadersService,
                    useValue: streamHeaders,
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
        fixture.componentRef.setInput('title', 'Recovery stream');
        fixture.componentRef.setInput('playbackSessionKey', 'content-a');
    });

    afterEach(() => {
        fixture.destroy();
        forgetSoundlessFilms();
    });

    it('retries an ended stream once, without treating the replacement as ended', async () => {
        await render();
        const player = fixture.debugElement.query(
            By.directive(StubHtmlVideoPlayerComponent)
        ).componentInstance as StubHtmlVideoPlayerComponent;
        const before = component.reloadToken();
        expect(component.retryFailedPlayback()).toBe(false);
        player.playbackEnded.emit();
        expect(component.visiblePlaybackDiagnostic()).toBeNull();
        expect(component.retryFailedPlayback()).toBe(true);
        expect(component.reloadToken()).toBe(before + 1);
        await render();
        player.playbackEnded.emit();
        expect(component.retryFailedPlayback()).toBe(false);
        expect(component.reloadToken()).toBe(before + 1);
    });

    it('requires fresh playback confirmation after retrying the same source', async () => {
        const playback = {
            streamUrl: 'https://example.test/synthetic-live.m3u8',
            title: 'Synthetic Live',
            isLive: true,
        };
        fixture.componentRef.setInput('playback', playback);
        await render();
        const current = () =>
            fixture.debugElement.query(
                By.directive(StubHtmlVideoPlayerComponent)
            ).componentInstance as StubHtmlVideoPlayerComponent;
        const report = { currentTime: 1, duration: 0, playing: true };
        const previous = current();
        previous.timeUpdate.emit(report);
        expect(component.hasStartedPlayback()).toBe(true);
        previous.playbackIssue.emit(networkIssue());
        component.retryPlayback();
        expect(component.playback()).toBe(playback);
        expect(component.hasStartedPlayback()).toBe(false);
        await render();
        previous.timeUpdate.emit(report);
        expect(component.hasStartedPlayback()).toBe(false);
        current().timeUpdate.emit(report);
        expect(component.hasStartedPlayback()).toBe(true);
    });

    it('tries advertised TS once after initial terminal HLS HTTP failure', async () => {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/live.m3u8',
            title: 'Live',
            isLive: true,
            liveAutoTsUrl: 'https://example.com/live.ts',
            headers: { 'User-Agent': 'fixture-agent' },
        });
        const anotherVersion = () => true;
        fixture.componentRef.setInput('anotherVersion', anotherVersion);
        await render();
        const oldBinding = currentBinding();
        component.handlePlaybackIssue(
            { ...networkIssue(), httpStatus: 403 },
            oldBinding
        );
        await render();
        expect(component.resolvedPlayback().streamUrl).toBe(
            'https://example.com/live.ts'
        );
        expect(component.resolvedPlayback().headers).toEqual({
            'User-Agent': 'fixture-agent',
        });
        expect(component.selectedPlayer()).toBe(VideoPlayer.Html5Player);
        // DEFAUT-CHAINE-MUETTE-SANS-RELEVE: its engine asks the host itself.
        const { componentInstance: player } = fixture.debugElement.query(
            By.directive(StubHtmlVideoPlayerComponent)
        ) as { componentInstance: StubHtmlVideoPlayerComponent };
        expect(player.anotherVersion()).toBe(anotherVersion);
        const tsBinding = currentBinding();
        component.handlePlaybackIssue(networkIssue(), tsBinding);
        await render();
        expect(component.activeBinding()).toBe(tsBinding);
        expect(component.visiblePlaybackDiagnostic()).not.toBeNull();
        component.handlePlaybackIssue(networkIssue(), oldBinding);
        expect(component.activeBinding()).toBe(tsBinding);
    });

    it('uses actual playing output to suppress fallback after playback starts', async () => {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/live.m3u8',
            title: 'Live',
            isLive: true,
            liveAutoTsUrl: 'https://example.com/live.ts',
        });
        await render();
        const player = fixture.debugElement.query(
            By.directive(StubHtmlVideoPlayerComponent)
        ).componentInstance as StubHtmlVideoPlayerComponent;
        player.playbackStarted.emit();
        player.playbackIssue.emit({
            ...networkIssue(),
            httpStatus: 403,
        });
        await render();
        expect(component.resolvedPlayback().streamUrl).toBe(
            'https://example.com/live.m3u8'
        );
        expect(component.visiblePlaybackDiagnostic()).not.toBeNull();
    });

    it.each<[string, (player: StubHtmlVideoPlayerComponent) => void]>([
        [
            'a refusal',
            (player) =>
                player.playbackIssue.emit({
                    ...networkIssue(),
                    httpStatus: 403,
                }),
        ],
        // DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7.
        [
            'a list without its sound, refused by hls.js next',
            (player) => {
                player.playTs()?.(MUTE);
                player.playbackIssue.emit(networkIssue());
            },
        ],
    ])(
        'after %s, destroys the previous transport before the TS header handoff',
        async (_, fails) => {
            fixture.componentRef.setInput('playback', {
                streamUrl: 'https://example.com/live.m3u8',
                title: 'Live',
                isLive: true,
                liveAutoTsUrl: 'https://example.com/live.ts',
            });
            await render();
            const player = fixture.debugElement.query(
                By.directive(StubHtmlVideoPlayerComponent)
            );
            const events: string[] = [];
            player.injector
                .get(DestroyRef)
                .onDestroy(() => events.push('destroy-hls'));
            streamHeaders.apply.mockImplementationOnce(() => {
                events.push('ts-headers');
                return null;
            });
            // Its host would play another version of the channel.
            const failed = jest.fn();
            component.playbackFailed.subscribe(failed);
            fails(player.componentInstance as StubHtmlVideoPlayerComponent);
            await render();
            expect(failed).not.toHaveBeenCalled();
            expect(events).toEqual(['destroy-hls', 'ts-headers']);
            expect(component.resolvedPlayback().streamUrl).toBe(
                'https://example.com/live.ts'
            );
        }
    );

    it('ignores playing and failure from the old channel before the new render', async () => {
        await render();
        const oldBinding = currentBinding();
        const oldPlayer = fixture.debugElement.query(
            By.directive(StubHtmlVideoPlayerComponent)
        ).componentInstance as StubHtmlVideoPlayerComponent;
        fixture.componentRef.setInput(
            'playbackSessionKey',
            'another-playlist/channel'
        );
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/new.m3u8',
            title: 'Live',
            isLive: true,
            liveAutoTsUrl: 'https://example.com/new.ts',
        });
        component.handlePlaybackStarted(oldBinding);
        component.handlePlaybackIssue(
            { ...networkIssue(), httpStatus: 403 },
            oldBinding
        );
        oldPlayer.playTs()?.(MUTE);
        await render();
        expect(component.resolvedPlayback().streamUrl).toBe(
            'https://example.com/new.m3u8'
        );
        const binding = currentBinding();
        component.handlePlaybackIssue(
            { ...networkIssue(), httpStatus: 403 },
            binding
        );
        await render();
        expect(component.resolvedPlayback().streamUrl).toBe(
            'https://example.com/new.ts'
        );
    });

    // C96-2 B (since H26-5-1b): the host asks whether the address went down
    // when the player's own recovery takes over — for the stream shown only.
    it('passes on the reconnect notice of the stream shown, never a replaced one', async () => {
        await render();
        const reconnecting = jest.fn();
        const subscription =
            component.playbackReconnecting.subscribe(reconnecting);
        const oldBinding = currentBinding();
        component.handlePlaybackReconnecting(oldBinding);
        expect(reconnecting).toHaveBeenCalledTimes(1);
        fixture.componentRef.setInput(
            'playbackSessionKey',
            'another-playlist/channel'
        );
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/new.ts',
            title: 'Live',
            isLive: true,
        });
        await render();
        component.handlePlaybackReconnecting(oldBinding);
        expect(reconnecting).toHaveBeenCalledTimes(1);
        component.handlePlaybackReconnecting(currentBinding());
        expect(reconnecting).toHaveBeenCalledTimes(2);
        subscription.unsubscribe();
    });

    function currentBinding() {
        const current = component.activeBinding();
        if (!current) throw new Error('Expected a mounted playback binding');
        return current;
    }

    async function render(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }
});
function networkIssue(): PlaybackDiagnostic {
    return {
        code: PlaybackDiagnosticCode.NetworkError,
        source: PlaybackDiagnosticSource.Hls,
        sourceUrl: 'https://example.com/live.m3u8',
        container: 'm3u8',
        player: 'html5',
        audioCodecs: [],
        videoCodecs: [],
    };
}
