import { CdkCopyToClipboard } from '@angular/cdk/clipboard';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    PlaybackRecommendationReason,
    PlaybackRuntimeSupport,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    StreamProbeService,
    StreamRefusalService,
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

/** Why the provider refused it, as its account says (4.29). */
const REFUSALS = {
    fr: {
        expired: 'Abonnement fini',
        closed: 'Compte refusé',
        full: 'Compte plein',
        network: 'Ton fournisseur refuse ce réseau',
    },
    en: {
        expired: 'Subscription over',
        closed: 'Account refused',
        full: 'Account full',
        network: 'Your provider refuses this network',
    },
} as const;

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

    describe('in the phone app (4.50)', () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const tell = jest.fn();
        const button = (name: string) =>
            (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
                `[data-test-id="${name}"]`
            );
        /** The panel as the app has it: `inApp` is read once, at its birth. */
        const openPanel = (inputs: Record<string, unknown> = {}) => {
            fixture = TestBed.createComponent(PlaybackDiagnosticPanelComponent);
            const all = {
                diagnostic: FAILED,
                recommendations: [
                    {
                        action: 'retry',
                        reason: PlaybackRecommendationReason.RetryUnknownFailure,
                        priority: 'primary',
                    },
                ],
                playback: PLAYBACK,
                startTime: 754.2,
                isDesktop: false,
                playbackExternallyTransferable: true,
                ...inputs,
            };
            for (const [name, value] of Object.entries(all))
                fixture.componentRef.setInput(name, value);
            fixture.detectChanges();
        };

        beforeEach(() => {
            tell.mockClear();
            page.AuroraPhone = { tell };
        });
        afterEach(() => delete page.AuroraPhone);

        it.each(['fr', 'en'] as const)(
            '%s: says every refusal without a browser, its rules, or an address',
            (language) => {
                const translate = TestBed.inject(TranslateService);
                translate.setTranslation(
                    language,
                    JSON.parse(
                        readFileSync(
                            resolve(
                                process.cwd(),
                                `apps/web/src/assets/i18n/${language}.json`
                            ),
                            'utf8'
                        )
                    )
                );
                translate.use(language);
                const said = () =>
                    (fixture.nativeElement as HTMLElement).textContent?.replace(
                        /\s+/g,
                        ' '
                    ) ?? '';
                const OF_A_BROWSER =
                    /navigateur|browser|chromium|\bCORS\b|proxy|\bURLs?\b|en-têtes|headers|lecteur externe|external player|pipeline/i;

                for (const code of Object.values(PlaybackDiagnosticCode)) {
                    for (const more of [
                        {},
                        { videoCodecs: ['hvc1'], audioCodecs: ['ec-3'] },
                        {
                            runtimeSupport:
                                PlaybackRuntimeSupport.DrmConfigurationUnsupported,
                        },
                    ])
                        for (const transferable of [true, false]) {
                            openPanel({
                                diagnostic: {
                                    ...FAILED,
                                    ...more,
                                    code,
                                    source: PlaybackDiagnosticSource.Native,
                                },
                                playbackExternallyTransferable: transferable,
                            });
                            // Its raw code stays, in the technical details.
                            expect(said().replace(code, '')).not.toMatch(
                                OF_A_BROWSER
                            );
                            // Every key has its sentence.
                            expect(said()).not.toMatch(/PLAYBACK_DIAGNOSTICS/);
                        }
                }

                // 4.29: the true reason, in the place of « Rien reçu ».
                const refusals = TestBed.inject(StreamRefusalService);
                for (const reason of [
                    'expired',
                    'closed',
                    'full',
                    'network',
                ] as const) {
                    refusals.tell(PLAYBACK.streamUrl, reason);
                    openPanel({ providerSilent: true });
                    expect(badge()).toContain(REFUSALS[language][reason]);
                    expect(said()).not.toMatch(OF_A_BROWSER);
                    // Its four sentences: none is a key.
                    expect(said()).not.toMatch(/PLAYBACK_DIAGNOSTICS/);
                    expect(report().providerRefusal).toBe(reason);
                }
                refusals.tell(PLAYBACK.streamUrl, null);

                // Out of the app, the page keeps the words it had.
                delete page.AuroraPhone;
                openPanel({
                    diagnostic: {
                        ...FAILED,
                        code: PlaybackDiagnosticCode.BrowserAccessError,
                    },
                });
                expect(said()).toMatch(/\bCORS\b/);
                expect(button('playback-copy-url')).not.toBeNull();
                expect(button('playback-other-player')).toBeNull();
            }
        );

        it('hands the video to another player where it was, for its place there to come back, and never copies its address', () => {
            const contentInfo = {
                playlistId: 'a',
                contentXtreamId: 7,
                contentType: 'vod' as const,
            };
            const knownDurationSeconds = 6200;
            openPanel({
                playback: { ...PLAYBACK, contentInfo, knownDurationSeconds },
            });
            expect(button('playback-copy-url')).toBeNull();
            button('playback-other-player')?.click();
            const url = PLAYBACK.streamUrl;
            const film = {
                url,
                content: contentInfo,
                startSeconds: 754.2,
                durationSeconds: knownDurationSeconds,
                handedAt: expect.any(Number),
            };
            expect(tell.mock.calls).toEqual([
                ['openExternal', url, 'Brothers', 754.2, expect.any(String)],
            ]);
            expect(JSON.parse(tell.mock.calls[0][4])).toEqual(film);
            tell.mockClear();
            // The phone app's own window, once a video fails, hands over the same.
            const offered: string[] = [];
            fixture.nativeElement.addEventListener(
                'iptvnator:playback-issue',
                ({ detail }: CustomEvent) => offered.push(detail.film)
            );
            fixture.componentRef.setInput('diagnostic', { ...FAILED });
            fixture.detectChanges();
            TestBed.tick();
            expect(offered.map((said) => JSON.parse(said))).toEqual([film]);
            // No place of its own (a channel): nothing is awaited back.
            openPanel();
            button('playback-other-player')?.click();
            expect(tell.mock.calls).toEqual([
                ['openExternal', url, 'Brothers', 754.2, null],
            ]);

            // A protected one, or a film its PC sends: nobody else can open it.
            openPanel({ playbackExternallyTransferable: false });
            expect(button('playback-other-player')).toBeNull();
            openPanel({ playback: { ...PLAYBACK, localFile: 'C:/7.mkv' } });
            expect(button('playback-other-player')).toBeNull();
        });
    });
});
