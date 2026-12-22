import { CdkCopyToClipboard } from '@angular/cdk/clipboard';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { StreamProbeService } from '@iptvnator/services';
import { PlaybackDiagnosticPanelComponent } from './playback-diagnostic-panel.component';

/**
 * 3R-DIAG-NATIF-CANPLAYTYPE-F4 (Hugo's phone, 11 Dec 2026 at 23:16: his
 * copied diagnostic said « unsupported-container », a native 4, on a .mkv his
 * PC reads): the copy now says what this browser reads — Matroska, H.264,
 * HEVC, AAC, AC-3, E-AC-3 —, so one copy tells a refused container from a
 * refused sound. Kept apart from the panel's own spec (the 5th window's).
 */
const PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'http://provider.example/movie/user/pass/7.mkv',
    title: 'Brothers',
};

const REFUSED: PlaybackDiagnostic = {
    code: PlaybackDiagnosticCode.UnsupportedContainer,
    source: PlaybackDiagnosticSource.Native,
    sourceUrl: PLAYBACK.streamUrl,
    container: 'matroska',
    player: 'html5',
    audioCodecs: [],
    videoCodecs: [],
    nativeErrorCode: 4,
};

const supported = (yes: boolean) =>
    ({
        supported: yes,
        smooth: yes,
        powerEfficient: yes,
    }) as MediaCapabilitiesDecodingInfo;

describe('PlaybackDiagnosticPanelComponent: what the browser reads (3R-DIAG-NATIF-CANPLAYTYPE-F4)', () => {
    let fixture: ComponentFixture<PlaybackDiagnosticPanelComponent>;
    let decodingInfo: jest.Mock<
        Promise<MediaCapabilitiesDecodingInfo>,
        [MediaDecodingConfiguration]
    >;
    const hadMediaSource = Object.getOwnPropertyDescriptor(
        window,
        'MediaSource'
    );
    const hadCapabilities = Object.getOwnPropertyDescriptor(
        window.navigator,
        'mediaCapabilities'
    );

    const copied = () =>
        fixture.debugElement
            .query(By.css('[data-test-id="playback-copy-diagnostic"]'))
            .injector.get(CdkCopyToClipboard).text;
    const report = () => JSON.parse(copied());
    /** decodingInfo's answers are plain promises: past every one of them. */
    const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

    beforeEach(async () => {
        jest.spyOn(
            HTMLMediaElement.prototype,
            'canPlayType'
        ).mockImplementation((type: string) =>
            type.includes('avc1') || type.includes('mp4a') ? 'probably' : ''
        );
        Object.defineProperty(window, 'MediaSource', {
            configurable: true,
            value: { isTypeSupported: (type: string) => !type.includes('c-3') },
        });
        decodingInfo = jest.fn(async (configuration) =>
            supported(
                configuration.type === 'file' ||
                    !(configuration.audio?.contentType ?? '').includes('c-3')
            )
        );
        Object.defineProperty(window.navigator, 'mediaCapabilities', {
            configurable: true,
            value: { decodingInfo },
        });
        await TestBed.configureTestingModule({
            imports: [
                PlaybackDiagnosticPanelComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: StreamProbeService,
                    useValue: {
                        isAvailable: false,
                        onDemandAvailable: false,
                        lastAnswer: () => null,
                        isUnreachable: () => false,
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(PlaybackDiagnosticPanelComponent);
        fixture.componentRef.setInput('diagnostic', REFUSED);
        fixture.componentRef.setInput('recommendations', []);
        fixture.componentRef.setInput('playback', PLAYBACK);
        fixture.componentRef.setInput('isDesktop', false);
        fixture.componentRef.setInput('playbackExternallyTransferable', false);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        if (hadMediaSource) {
            Object.defineProperty(window, 'MediaSource', hadMediaSource);
        } else {
            delete (window as { MediaSource?: unknown }).MediaSource;
        }
        if (hadCapabilities) {
            Object.defineProperty(
                window.navigator,
                'mediaCapabilities',
                hadCapabilities
            );
        } else {
            delete (window.navigator as { mediaCapabilities?: unknown })
                .mediaCapabilities;
        }
    });

    it('copies canPlayType and isTypeSupported at once, then decodingInfo — never the address', async () => {
        fixture.detectChanges();

        expect(report().browserSupport).toMatchObject({
            matroska: { file: 'no', mediaSource: true },
            'mp4-h264': { file: 'probably', mediaSource: true },
            'mp4-ac3': { file: 'no', mediaSource: false },
        });
        expect(report().browserSupport['mp4-ac3']).not.toHaveProperty(
            'decodingFile'
        );

        await settled();
        fixture.detectChanges();

        expect(report().browserSupport['mp4-ac3']).toEqual({
            file: 'no',
            mediaSource: false,
            decodingFile: true,
            decodingMediaSource: false,
        });
        expect(copied()).not.toContain('provider.example');
    });

    it('asks nothing for a failure the app read before, or another engine’s', async () => {
        fixture.componentRef.setInput('diagnostic', {
            ...REFUSED,
            code: PlaybackDiagnosticCode.NetworkError,
            sourceReadBefore: true,
        });
        fixture.detectChanges();
        await settled();

        expect(report()).not.toHaveProperty('browserSupport');

        fixture.componentRef.setInput('diagnostic', {
            ...REFUSED,
            source: PlaybackDiagnosticSource.Shaka,
            nativeErrorCode: undefined,
        });
        fixture.detectChanges();
        await settled();

        expect(report()).not.toHaveProperty('browserSupport');
        expect(decodingInfo).not.toHaveBeenCalled();
    });

    it('keeps a late answer for the diagnostic it was asked for only', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        decodingInfo.mockImplementation(async () => {
            await gate;
            return supported(true);
        });
        fixture.detectChanges();
        expect(decodingInfo).toHaveBeenCalled();

        fixture.componentRef.setInput('diagnostic', {
            ...REFUSED,
            code: PlaybackDiagnosticCode.NetworkError,
            nativeErrorCode: 2,
        });
        fixture.detectChanges();
        release();
        await settled();
        fixture.detectChanges();

        expect(
            (
                fixture.componentInstance as unknown as {
                    decoding(): unknown;
                }
            ).decoding()
        ).toBeNull();
        expect(report()).not.toHaveProperty('browserSupport');
    });

    it('never lends the answer of the diagnostic before to the next one', async () => {
        fixture.detectChanges();
        await settled();
        fixture.detectChanges();
        expect(report().browserSupport['mp4-ac3']).toHaveProperty(
            'decodingFile',
            true
        );

        // The next refusal asks again; its own answer is slower.
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        decodingInfo.mockImplementation(async () => {
            await gate;
            return supported(false);
        });
        fixture.componentRef.setInput('diagnostic', {
            ...REFUSED,
            nativeErrorCode: 3,
        });
        fixture.detectChanges();

        expect(report().browserSupport['mp4-ac3']).toEqual({
            file: 'no',
            mediaSource: false,
        });

        release();
        await settled();
        fixture.detectChanges();

        expect(report().browserSupport['mp4-ac3']).toEqual({
            file: 'no',
            mediaSource: false,
            decodingFile: false,
            decodingMediaSource: false,
        });
    });
});
