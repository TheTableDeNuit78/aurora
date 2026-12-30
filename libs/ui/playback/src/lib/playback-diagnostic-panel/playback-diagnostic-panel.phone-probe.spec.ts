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
import {
    StreamProbeService,
    type StreamProbeAnswer,
} from '@iptvnator/services';
import { PlaybackDiagnosticPanelComponent } from './playback-diagnostic-panel.component';

/**
 * C510 B (Hugo, 11 Dec 2026 at 15:51: « 510. On fait ton avis »; his phone's
 * copied diagnostic of 10 Dec 2026 at 02:07 said nothing of the provider):
 * on the phone, the probe its PC made after the failure (C425 B, on demand)
 * is the cause the panel tells and the answer its copied diagnostic gives.
 * Kept apart from the panel's own spec (the 5th window's).
 */
const PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'http://provider.example/movie/user/pass/7.mkv',
    title: 'Brothers',
};

const FAILED: PlaybackDiagnostic = {
    code: PlaybackDiagnosticCode.NetworkError,
    source: PlaybackDiagnosticSource.Source,
    sourceUrl: PLAYBACK.streamUrl,
    container: 'matroska',
    mimeType: 'video/matroska',
    player: 'html5',
    audioCodecs: [],
    videoCodecs: [],
};

interface PhoneProbes {
    /** The phone has no probe of its own, ever. */
    readonly isAvailable: false;
    onDemandAvailable: boolean;
    heard: StreamProbeAnswer | null;
    lastAnswer(url: string | undefined): StreamProbeAnswer | null;
    isUnreachable(url: string | undefined): boolean;
}

describe('PlaybackDiagnosticPanelComponent on the phone (C510 B)', () => {
    let fixture: ComponentFixture<PlaybackDiagnosticPanelComponent>;
    let probes: PhoneProbes;

    const copied = () =>
        fixture.debugElement
            .query(By.css('[data-test-id="playback-copy-diagnostic"]'))
            .injector.get(CdkCopyToClipboard).text;
    const report = () => JSON.parse(copied());
    const badge = () =>
        (fixture.nativeElement as HTMLElement).querySelector(
            '.web-player-diagnostic__badge'
        )?.textContent ?? '';

    beforeEach(async () => {
        probes = {
            isAvailable: false,
            onDemandAvailable: true,
            heard: null,
            lastAnswer(url) {
                return url === PLAYBACK.streamUrl ? this.heard : null;
            },
            isUnreachable(url) {
                return (
                    url === PLAYBACK.streamUrl &&
                    this.heard?.unreachable === true
                );
            },
        };
        await TestBed.configureTestingModule({
            imports: [
                PlaybackDiagnosticPanelComponent,
                TranslateModule.forRoot(),
            ],
            providers: [{ provide: StreamProbeService, useValue: probes }],
        }).compileComponents();

        fixture = TestBed.createComponent(PlaybackDiagnosticPanelComponent);
        fixture.componentRef.setInput('diagnostic', FAILED);
        fixture.componentRef.setInput('recommendations', []);
        fixture.componentRef.setInput('playback', PLAYBACK);
        fixture.componentRef.setInput('isDesktop', false);
        fixture.componentRef.setInput('playbackExternallyTransferable', false);
    });

    it('before its PC answered: « none », never « unavailable »', () => {
        fixture.detectChanges();

        expect(report()).toMatchObject({ providerProbe: 'none' });
    });

    it('its PC found no way in: « Ton fournisseur ne répond pas », and the copy says so — never the address', () => {
        probes.heard = { httpStatus: 0, unreachable: true, at: Date.now() };
        fixture.detectChanges();

        expect(fixture.componentInstance.providerUnreachable()).toBe(true);
        expect(badge()).toContain(
            'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE.TITLE'
        );
        expect(report()).toMatchObject({ providerProbe: 'unreachable' });
        expect(report()).not.toHaveProperty('providerHttpStatus');
        expect(copied()).not.toContain('provider.example');
    });

    it('its PC heard the server: its status and its empty body, copied', () => {
        probes.heard = { httpStatus: 200, emptyBody: true, at: Date.now() };
        fixture.detectChanges();

        expect(report()).toMatchObject({
            providerProbe: 'answered',
            providerHttpStatus: 200,
            providerEmptyBody: true,
        });
    });

    it('without its PC (no server, or one that refuses it): « unavailable », as before', () => {
        probes.onDemandAvailable = false;
        probes.heard = { httpStatus: 200, at: Date.now() };
        fixture.detectChanges();

        expect(report()).toMatchObject({ providerProbe: 'unavailable' });
        expect(report()).not.toHaveProperty('providerHttpStatus');
    });
});
