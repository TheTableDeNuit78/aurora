import { CdkCopyToClipboard } from '@angular/cdk/clipboard';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatTooltip } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    PlaybackRecommendationReason,
    type PlaybackDiagnostic,
    type PlaybackRecommendation,
} from '@iptvnator/playback/util';
import type {
    ResolvedPortalPlayback,
    VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { StreamProbeService } from '@iptvnator/services';
import { PlaybackDiagnosticPanelComponent } from './playback-diagnostic-panel.component';

const DIAGNOSTIC: PlaybackDiagnostic = {
    code: PlaybackDiagnosticCode.UnsupportedContainer,
    source: PlaybackDiagnosticSource.Source,
    sourceUrl: 'https://example.com/archive/movie.mkv',
    container: 'matroska',
    mimeType: 'video/matroska',
    player: 'html5',
    audioCodecs: [],
    videoCodecs: [],
};

const PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'https://example.com/archive/movie.mkv',
    title: 'Example Movie',
};

const PANEL_STYLE_SOURCE = readFileSync(
    resolve(
        process.cwd(),
        'libs/ui/playback/src/lib/playback-diagnostic-panel/playback-diagnostic-panel.component.scss'
    ),
    'utf8'
);

function contrastRatio(foreground: string, background: string): number {
    const luminance = (hex: string): number => {
        const channels = [1, 3, 5].map((offset) =>
            Number.parseInt(hex.slice(offset, offset + 2), 16)
        );
        const [red, green, blue] = channels.map((channel) => {
            const normalized = channel / 255;
            return normalized <= 0.04045
                ? normalized / 12.92
                : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return red * 0.2126 + green * 0.7152 + blue * 0.0722;
    };
    const values = [luminance(foreground), luminance(background)].sort(
        (left, right) => right - left
    );

    return (values[0] + 0.05) / (values[1] + 0.05);
}

function recommendation(
    action: PlaybackRecommendation['action'],
    overrides: Partial<PlaybackRecommendation> = {}
): PlaybackRecommendation {
    if (action === 'retry') {
        return {
            action,
            reason: PlaybackRecommendationReason.RetryTransientFailure,
            priority: 'secondary',
            ...overrides,
        } as PlaybackRecommendation;
    }
    return {
        action,
        reason: PlaybackRecommendationReason.AlternativeSourceAvailable,
        priority: 'secondary',
        ...overrides,
    } as PlaybackRecommendation;
}

function source(index: number): VodSourceDescriptor {
    return {
        id: `playlist-${index}:xtream:${index}`,
        playlistId: `playlist-${index}`,
        playlistName: `Portal ${index}`,
        portalType: 'xtream',
        contentId: index,
        rawTitle: `Example Movie ${index}`,
        matchConfidence: 'exact',
        isActive: false,
        isPinned: false,
        isTried: false,
        probe: { status: 'idle' },
    };
}

describe('PlaybackDiagnosticPanelComponent', () => {
    let fixture: ComponentFixture<PlaybackDiagnosticPanelComponent>;
    let component: PlaybackDiagnosticPanelComponent;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                PlaybackDiagnosticPanelComponent,
                TranslateModule.forRoot(),
            ],
        })
            .overrideComponent(PlaybackDiagnosticPanelComponent, {
                add: { styles: [PANEL_STYLE_SOURCE] },
            })
            .compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PLAYBACK_DIAGNOSTICS: {
                RECOMMENDATIONS_LABEL: 'Recommended recovery actions',
            },
            PORTALS: {
                MULTI_SOURCE: {
                    MORE_SOURCES: '{{count}} more sources',
                    TRY_ANOTHER_SOURCE: 'Try another source',
                },
            },
        });
        translate.use('en');

        fixture = TestBed.createComponent(PlaybackDiagnosticPanelComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('diagnostic', DIAGNOSTIC);
        fixture.componentRef.setInput('recommendations', []);
        fixture.componentRef.setInput('playback', PLAYBACK);
        fixture.componentRef.setInput('isDesktop', false);
        fixture.componentRef.setInput('playbackExternallyTransferable', true);
    });

    // C179 (Hugo, 29 Nov 2026 at 02:27: « s'il y a déjà une personne dessus,
    // mettre du coup le message. Pour dire qu'il y a quelqu'un sur le
    // compte »).
    it('says somebody else is on the account for a refused stream, only when the host found one (C179)', () => {
        TestBed.inject(TranslateService).setTranslation(
            'en',
            {
                PLAYBACK_DIAGNOSTICS: {
                    ACCOUNT_IN_USE: {
                        TITLE: 'Somebody is already on this account',
                        DESCRIPTION: 'Stop the other playback, then try again.',
                    },
                    NETWORK_ERROR: {
                        TITLE: 'The stream could not be loaded',
                        DESCRIPTION: 'A network error.',
                    },
                },
            },
            true
        );
        const refused: PlaybackDiagnostic = {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.NetworkError,
            httpStatus: 407,
        };
        const text = (selector: string) =>
            (fixture.nativeElement as HTMLElement).querySelector(selector)
                ?.textContent ?? '';
        fixture.componentRef.setInput('diagnostic', refused);
        fixture.detectChanges();
        expect(text('.web-player-diagnostic__badge')).toContain(
            'The stream could not be loaded'
        );

        fixture.componentRef.setInput('accountInUse', true);
        fixture.detectChanges();
        expect(text('.web-player-diagnostic__badge')).toContain(
            'Somebody is already on this account'
        );
        expect(text('.web-player-diagnostic__description')).toContain(
            'Stop the other playback, then try again.'
        );

        // A codec error had bytes: its own explanation stays.
        fixture.componentRef.setInput('diagnostic', {
            ...refused,
            code: PlaybackDiagnosticCode.UnsupportedCodec,
        });
        fixture.detectChanges();
        expect(text('.web-player-diagnostic__badge')).not.toContain('Somebody');
    });

    // 3R-LIGNE-TECHNIQUE-LECTEUR-F4 (the 4, 10 Dec 2026, a night choice):
    // the grey monospace line under the explanation (« matroska »,
    // « HTTP 407 », raw codec strings) is no longer shown — the explanation
    // says the cause in words, the codec hint names the codecs plainly, and
    // every value stays one click away in « Technical details ».
    it('shows no technical line under the explanation; every value stays in the details (3R-LIGNE-TECHNIQUE-LECTEUR-F4)', () => {
        const host = fixture.nativeElement as HTMLElement;
        const meta = () => host.querySelector('.web-player-diagnostic__meta');
        const details = () =>
            host.querySelector('[data-test-id="playback-diagnostic-details"]')
                ?.textContent ?? '';
        const codecIssue: PlaybackDiagnostic = {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.UnsupportedCodec,
            audioCodecs: ['ac-3'],
            videoCodecs: ['hvc1.1.6.L93.B0'],
        };
        const refused: PlaybackDiagnostic = {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.NetworkError,
            source: PlaybackDiagnosticSource.MpegTs,
            httpStatus: 407,
            mpegTs: {
                engineType: 'NetworkError',
                engineDetails: 'HttpStatusCodeInvalid',
                disposition: 'terminal',
                stage: 'loader',
                failure: 'http',
                httpStatus: 407,
            },
        };

        // A container only: « matroska » used to sit under the explanation.
        fixture.detectChanges();
        expect(meta()).toBeNull();
        expect(details()).toContain('matroska');

        fixture.componentRef.setInput('diagnostic', codecIssue);
        fixture.detectChanges();
        expect(meta()).toBeNull();
        expect(details()).toContain('hvc1.1.6.L93.B0');
        expect(details()).toContain('ac-3');
        expect(
            host.querySelector('[data-test-id="playback-codec-hint"]')
        ).not.toBeNull();

        fixture.componentRef.setInput('diagnostic', refused);
        fixture.detectChanges();
        expect(meta()).toBeNull();
        expect(details()).toContain('HTTP 407');

        fixture.componentRef.setInput('accountInUse', true);
        fixture.detectChanges();
        expect(meta()).toBeNull();

        fixture.componentRef.setInput('accountInUse', false);
        fixture.componentRef.setInput('diagnostic', codecIssue);
        fixture.componentRef.setInput('providerSilent', true);
        fixture.detectChanges();
        expect(meta()).toBeNull();
        expect(details()).toContain('hvc1.1.6.L93.B0');
    });

    // 3R-DETAILS-TECHNIQUES-ANGLAIS-F4 (his capture: « Origine : Native
    // media element », in English in the French app).
    it('says the origin in the app language in the technical details, an engine name as it is (3R-DETAILS-TECHNIQUES-ANGLAIS-F4)', () => {
        TestBed.inject(TranslateService).setTranslation(
            'en',
            {
                PLAYBACK_DIAGNOSTICS: {
                    DETAIL_SOURCE: 'Origine',
                    ORIGIN_NATIVE: 'Lecteur du navigateur',
                    ORIGIN_STREAM_INFO: 'Infos du flux',
                },
            },
            true
        );
        const host = fixture.nativeElement as HTMLElement;
        const origin = () =>
            [
                ...host.querySelectorAll(
                    '[data-test-id="playback-diagnostic-details"] .web-player-diagnostic__detail-row'
                ),
            ]
                .find(
                    (row) =>
                        row.querySelector('dt')?.textContent?.trim() ===
                        'Origine'
                )
                ?.querySelector('dd')
                ?.textContent?.trim();

        fixture.detectChanges();
        expect(origin()).toBe('Infos du flux');

        fixture.componentRef.setInput('diagnostic', {
            ...DIAGNOSTIC,
            source: PlaybackDiagnosticSource.Native,
        });
        fixture.detectChanges();
        expect(origin()).toBe('Lecteur du navigateur');

        fixture.componentRef.setInput('diagnostic', {
            ...DIAGNOSTIC,
            source: PlaybackDiagnosticSource.Hls,
        });
        fixture.detectChanges();
        expect(origin()).toBe('HLS.js');
    });

    // C425 B (Hugo, 9 Dec 2026 at 02:10: « tu mas dis brothers pour une case ,
    // j'ai pris 2 screens le film ne marche pas »; 02:30: « erreur a cause du
    // fournisseur »): the provider answers Brothers without a byte — the
    // panel says so. (MPV or VLC, which would get nothing more, went here;
    // since 3R-LECTEURS-HTML5-SEUL-F5, U1, no offer names them, and the
    // silence leaves every offer as it is.)
    it('tells the provider’s silence as the cause, every offer and « Réessayer » kept (C425 B)', () => {
        const codecIssue: PlaybackDiagnostic = {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.UnsupportedCodec,
            audioCodecs: ['ac-3'],
            videoCodecs: ['hvc1.1.6.L93.B0'],
        };
        const host = fixture.nativeElement as HTMLElement;
        const text = (selector: string) =>
            host.querySelector(selector)?.textContent ?? '';
        const offers = () =>
            [
                ...host.querySelectorAll(
                    '.web-player-diagnostic__player-card, .web-player-diagnostic__alternatives'
                ),
            ].map((card) => card.getAttribute('data-test-id'));
        fixture.componentRef.setInput('diagnostic', codecIssue);
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('recommendations', [
            recommendation('retry', { priority: 'primary' }),
            recommendation('alternative-source'),
        ]);
        fixture.detectChanges();
        const before = offers();
        expect(before).toEqual([
            'playback-retry',
            'playback-alternative-sources',
        ]);
        expect(
            host.querySelector('[data-test-id="playback-codec-hint"]')
        ).not.toBeNull();

        fixture.componentRef.setInput('providerSilent', true);
        fixture.detectChanges();
        expect(text('.web-player-diagnostic__badge')).toContain(
            'PLAYBACK_DIAGNOSTICS.PROVIDER_SILENT.TITLE'
        );
        expect(text('.web-player-diagnostic__headline')).toContain(
            'PLAYBACK_DIAGNOSTICS.PROVIDER_SILENT.FILM'
        );
        expect(text('.web-player-diagnostic__description')).toContain(
            'PLAYBACK_DIAGNOSTICS.PROVIDER_SILENT.DESCRIPTION'
        );
        expect(offers()).toEqual(before);
        expect(
            host.querySelector('[data-test-id="playback-codec-hint"]')
        ).toBeNull();

        // An episode says « cet épisode ».
        fixture.componentRef.setInput('playback', {
            ...PLAYBACK,
            contentInfo: {
                playlistId: 'p1',
                contentXtreamId: 501,
                contentType: 'episode',
                seriesXtreamId: 40,
            },
        });
        fixture.detectChanges();
        expect(text('.web-player-diagnostic__headline')).toContain(
            'PLAYBACK_DIAGNOSTICS.PROVIDER_SILENT.EPISODE'
        );

        // Once it answers again, the engine's own words come back.
        fixture.componentRef.setInput('providerSilent', false);
        fixture.detectChanges();
        expect(offers()).toEqual(before);
        expect(text('.web-player-diagnostic__badge')).not.toContain(
            'PROVIDER_SILENT'
        );
    });

    // 3R-COMPTE-PLEIN-MUET-APRES-COUPURE-F1 (Hugo, 22 Dec 2026 at 21:35).
    it('says « Compte plein » for a cut film, before the provider’s silence, « Réessayer » with its warning', () => {
        const host = fixture.nativeElement as HTMLElement;
        const said = () =>
            [
                '.web-player-diagnostic__badge',
                '.web-player-diagnostic__headline',
                '.web-player-diagnostic__description',
                '[data-test-id="playback-retry"] .web-player-diagnostic__player-hint',
            ].map((part) => host.querySelector(part)?.textContent?.trim());
        fixture.componentRef.setInput('diagnostic', {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.NetworkError,
            sourceReadBefore: true,
        });
        fixture.componentRef.setInput('recommendations', [
            recommendation('retry', { priority: 'primary' }),
        ]);
        fixture.componentRef.setInput('accountInUse', true);
        fixture.componentRef.setInput('providerSilent', true);
        fixture.componentRef.setInput('accountFull', true);
        fixture.detectChanges();
        expect(said()).toEqual([
            'PLAYBACK_DIAGNOSTICS.ACCOUNT_FULL.TITLE',
            'PLAYBACK_DIAGNOSTICS.ACCOUNT_FULL.HEADLINE',
            'PLAYBACK_DIAGNOSTICS.ACCOUNT_FULL.DESCRIPTION',
            'PLAYBACK_DIAGNOSTICS.ACCOUNT_FULL.RETRY_HINT',
        ]);
    });

    // 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:24: « j'ai le
    // meme probleme sur pc quand je fais juste reprendre »): his provider
    // refused every connection, and the panel blamed the .mkv's container.
    describe('a provider whose server lets no connection in', () => {
        const host = () => fixture.nativeElement as HTMLElement;
        const text = (selector: string) =>
            host().querySelector(selector)?.textContent ?? '';
        const offers = () =>
            [
                ...host().querySelectorAll(
                    '.web-player-diagnostic__player-card, .web-player-diagnostic__alternatives'
                ),
            ].map((card) => card.getAttribute('data-test-id'));
        /** The host's probe of this server: refused, as on 10 Dec 2026. */
        async function serverRefuses(url = PLAYBACK.streamUrl) {
            (window as unknown as { electron?: unknown }).electron = {
                probeStreamUrl: jest.fn().mockResolvedValue({
                    status: 0,
                    url,
                    unreachable: true,
                }),
            };
            await TestBed.inject(StreamProbeService).probe(url);
        }
        async function serverAnswers(url = PLAYBACK.streamUrl) {
            (window as unknown as { electron?: unknown }).electron = {
                probeStreamUrl: jest
                    .fn()
                    .mockResolvedValue({ status: 404, url }),
            };
            await TestBed.inject(StreamProbeService).probe(url);
        }
        afterEach(() => {
            delete (window as unknown as { electron?: unknown }).electron;
        });

        beforeEach(() => {
            fixture.componentRef.setInput('isDesktop', true);
            // U1: once MPV and VLC around « Réessayer », taken out on a
            // refused server — no offer names them any more.
            fixture.componentRef.setInput('recommendations', [
                recommendation('retry', { priority: 'primary' }),
                recommendation('alternative-source'),
            ]);
        });

        it('says so instead of the container, every offer and « Réessayer » kept, and follows the server', async () => {
            fixture.detectChanges();
            const before = offers();
            expect(before).toEqual([
                'playback-retry',
                'playback-alternative-sources',
            ]);
            expect(text('.web-player-diagnostic__badge')).not.toContain(
                'PROVIDER_UNREACHABLE'
            );

            await serverRefuses();
            fixture.detectChanges();
            expect(component.providerUnreachable()).toBe(true);
            expect(text('.web-player-diagnostic__badge')).toContain(
                'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE.TITLE'
            );
            expect(text('.web-player-diagnostic__headline')).toContain(
                'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE.HEADLINE'
            );
            expect(text('.web-player-diagnostic__description')).toContain(
                'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE.DESCRIPTION'
            );
            expect(offers()).toEqual(before);

            // The server answers again: the engine's own words come back.
            await serverAnswers();
            fixture.detectChanges();
            expect(component.providerUnreachable()).toBe(false);
            expect(offers()).toEqual(before);
            expect(text('.web-player-diagnostic__badge')).not.toContain(
                'PROVIDER_UNREACHABLE'
            );
        });

        it.each([
            PlaybackDiagnosticCode.NetworkError,
            PlaybackDiagnosticCode.UnsupportedContainer,
            PlaybackDiagnosticCode.UnknownPlaybackError,
            PlaybackDiagnosticCode.BrowserAccessError,
        ])(
            'names it for a %s, a failure with no byte of the file',
            async (code) => {
                fixture.componentRef.setInput('diagnostic', {
                    ...DIAGNOSTIC,
                    code,
                });
                await serverRefuses();
                fixture.detectChanges();

                expect(component.providerUnreachable()).toBe(true);
                expect(
                    host().querySelector('[data-test-id="playback-codec-hint"]')
                ).toBeNull();
            }
        );

        it('never for a failure that had the file’s bytes, another server, or a silent provider', async () => {
            await serverRefuses();
            for (const code of [
                PlaybackDiagnosticCode.UnsupportedCodec,
                PlaybackDiagnosticCode.MediaDecodeError,
                PlaybackDiagnosticCode.DrmOrEncryption,
            ]) {
                fixture.componentRef.setInput('diagnostic', {
                    ...DIAGNOSTIC,
                    code,
                });
                fixture.detectChanges();
                expect(component.providerUnreachable()).toBe(false);
            }

            fixture.componentRef.setInput('diagnostic', DIAGNOSTIC);
            fixture.componentRef.setInput('playback', {
                ...PLAYBACK,
                streamUrl: 'https://elsewhere.example/archive/movie.mkv',
            });
            fixture.detectChanges();
            expect(component.providerUnreachable()).toBe(false);

            // A server that answered without a byte did answer: its message.
            fixture.componentRef.setInput('playback', PLAYBACK);
            fixture.componentRef.setInput('providerSilent', true);
            fixture.detectChanges();
            expect(component.providerUnreachable()).toBe(false);
            expect(text('.web-player-diagnostic__badge')).toContain(
                'PLAYBACK_DIAGNOSTICS.PROVIDER_SILENT.TITLE'
            );
        });

        it('comes before « somebody is on this account »', async () => {
            fixture.componentRef.setInput('diagnostic', {
                ...DIAGNOSTIC,
                code: PlaybackDiagnosticCode.NetworkError,
            });
            fixture.componentRef.setInput('accountInUse', true);
            await serverRefuses();
            fixture.detectChanges();

            expect(text('.web-player-diagnostic__badge')).toContain(
                'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE.TITLE'
            );
            expect(text('.web-player-diagnostic__description')).toContain(
                'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE.DESCRIPTION'
            );
        });

        // C647 B: on the phone no probe can ask, a cut film's account can.
        it('says so for a cut film whose account did not answer, and copies it', () => {
            fixture.componentRef.setInput('diagnostic', {
                ...DIAGNOSTIC,
                code: PlaybackDiagnosticCode.NetworkError,
            });
            fixture.componentRef.setInput('cut', {
                place: 'unreachable',
                attempts: 3,
            });
            fixture.detectChanges();
            expect(text('.web-player-diagnostic__badge')).toContain(
                'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE.TITLE'
            );
            expect(JSON.parse(component.diagnosticReport())).toMatchObject({
                accountPlace: 'unreachable',
                restartAttempts: 3,
            });

            // The account answered since: another cause again.
            fixture.componentRef.setInput('cut', {
                place: 'free',
                attempts: 3,
            });
            fixture.detectChanges();
            expect(component.providerUnreachable()).toBe(false);
        });

        // 3R-REESSAYER-INDICE-INJOIGNABLE-F4 (the 4th window, 10 Dec 2026):
        // under « Réessayer », the cause the panel tells — never « the error
        // identified no other compatible player », which blamed the player.
        it('says the cause under « Réessayer »: a provider not answering, sending nothing, or somebody on the account', async () => {
            const hints = () =>
                [
                    ...host().querySelectorAll(
                        '.web-player-diagnostic__player-card'
                    ),
                ].map((card) => [
                    card.getAttribute('data-test-id'),
                    card
                        .querySelector('.web-player-diagnostic__player-hint')
                        ?.textContent?.trim(),
                ]);
            fixture.componentRef.setInput('diagnostic', {
                ...DIAGNOSTIC,
                code: PlaybackDiagnosticCode.NetworkError,
                httpStatus: 407,
            });
            fixture.componentRef.setInput('recommendations', [
                recommendation('retry', {
                    reason: PlaybackRecommendationReason.RetryUnknownFailure,
                }),
            ]);
            fixture.detectChanges();
            const before = hints();
            expect(before).toEqual([
                [
                    'playback-retry',
                    'PLAYBACK_DIAGNOSTICS.REASON_RETRY_UNKNOWN_FAILURE',
                ],
            ]);

            // Somebody else on the account: « Réessayer » says when.
            fixture.componentRef.setInput('accountInUse', true);
            fixture.detectChanges();
            expect(hints()).toEqual([
                [
                    'playback-retry',
                    'PLAYBACK_DIAGNOSTICS.ACCOUNT_IN_USE.RETRY_HINT',
                ],
            ]);

            await serverRefuses();
            fixture.detectChanges();
            expect(hints()).toEqual([
                [
                    'playback-retry',
                    'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE.RETRY_HINT',
                ],
            ]);

            fixture.componentRef.setInput('providerSilent', true);
            fixture.detectChanges();
            expect(hints()).toEqual([
                [
                    'playback-retry',
                    'PLAYBACK_DIAGNOSTICS.PROVIDER_SILENT.RETRY_HINT',
                ],
            ]);

            // Nothing known any more: its own reason again.
            fixture.componentRef.setInput('providerSilent', false);
            fixture.componentRef.setInput('accountInUse', false);
            await serverAnswers();
            fixture.detectChanges();
            expect(hints()).toEqual(before);
        });

        // 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07): his copied
        // diagnostic could not tell the provider from the app.
        it('copies what the host’s probe last heard from this address — never the address', async () => {
            const copied = () =>
                fixture.debugElement
                    .query(By.css('[data-test-id="playback-copy-diagnostic"]'))
                    .injector.get(CdkCopyToClipboard).text;
            const report = () => JSON.parse(copied());
            (window as unknown as { electron?: unknown }).electron = {
                probeStreamUrl: jest
                    .fn()
                    // His provider at 04:13: « 200 », 17 bytes, no video.
                    .mockResolvedValueOnce({
                        status: 200,
                        url: PLAYBACK.streamUrl,
                        emptyBody: true,
                    })
                    .mockResolvedValueOnce({
                        status: 0,
                        url: PLAYBACK.streamUrl,
                        unreachable: true,
                    }),
            };
            fixture.componentRef.setInput('accountInUse', true);
            fixture.detectChanges();
            expect(report()).toMatchObject({
                providerProbe: 'none',
                accountInUse: true,
            });

            const probes = TestBed.inject(StreamProbeService);
            await probes.probe(
                PLAYBACK.streamUrl,
                'GET',
                {},
                {
                    detectEmptyBody: true,
                }
            );
            fixture.detectChanges();
            expect(report()).toMatchObject({
                providerProbe: 'answered',
                providerHttpStatus: 200,
                providerEmptyBody: true,
            });

            await probes.probe(PLAYBACK.streamUrl);
            fixture.componentRef.setInput('providerSilent', true);
            fixture.detectChanges();
            expect(report()).toMatchObject({
                providerProbe: 'unreachable',
                providerSilent: true,
            });
            expect(report()).not.toHaveProperty('providerHttpStatus');
            expect(copied()).not.toContain('example.com');
        });
    });

    it('publishes the issue and what was playing after render, once per issue, repeated codes included', () => {
        const events: unknown[] = [];
        fixture.nativeElement.addEventListener(
            'iptvnator:playback-issue',
            (event: CustomEvent) => events.push(event.detail)
        );
        fixture.componentRef.setInput('startTime', 754.2);
        fixture.detectChanges();
        TestBed.tick();
        const { code } = DIAGNOSTIC;
        const { streamUrl: url, title } = PLAYBACK;
        const issue = { code, url, title, startTime: 754.2, film: null };
        expect(events).toEqual([issue]);
        // The next video, before it has failed: the issue shown is not its own.
        const next = {
            streamUrl: 'https://synthetic.example/next.m3u8',
            title: 'Next Movie',
        };
        fixture.componentRef.setInput('playback', next);
        fixture.componentRef.setInput('startTime', 0);
        fixture.detectChanges();
        TestBed.tick();
        expect(events).toEqual([issue]);
        fixture.componentRef.setInput('diagnostic', {
            ...DIAGNOSTIC,
            sourceUrl: 'https://synthetic.example/next.m3u8',
        });
        fixture.detectChanges();
        TestBed.tick();
        expect(events).toEqual([
            issue,
            { ...issue, url: next.streamUrl, title: next.title, startTime: 0 },
        ]);
    });

    it('applies the component host style from the actual panel stylesheet', () => {
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;

        // The host covers the player as the panel's size container.
        expect(getComputedStyle(host).position).toBe('absolute');
        expect(PANEL_STYLE_SOURCE).toContain(
            'container: playback-diagnostic / size'
        );
    });

    it('renders supplied policy-ranked action buttons in order with priority styling', () => {
        const rankedRecommendations = [
            recommendation('alternative-source', { priority: 'primary' }),
            recommendation('retry'),
        ];

        fixture.componentRef.setInput('recommendations', rankedRecommendations);
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const [alternatives, retry] = [
            ...host.querySelectorAll<HTMLElement>(
                '.web-player-diagnostic__alternatives, .web-player-diagnostic__player-card'
            ),
        ];

        expect(alternatives.dataset['testId']).toBe(
            'playback-alternative-sources'
        );
        expect(
            alternatives.classList.contains(
                'web-player-diagnostic__alternatives--primary'
            )
        ).toBe(true);
        expect(retry.dataset['testId']).toBe('playback-retry');
        expect(
            retry.classList.contains(
                'web-player-diagnostic__player-card--primary'
            )
        ).toBe(false);
        expect(retry.tagName).toBe('BUTTON');
        expect(retry.getAttribute('type')).toBe('button');

        // Ranked first in its turn, « Réessayer » takes the priority styling.
        fixture.componentRef.setInput('recommendations', [
            recommendation('retry', { priority: 'primary' }),
        ]);
        fixture.detectChanges();
        expect(
            host
                .querySelector('[data-test-id="playback-retry"]')
                ?.classList.contains(
                    'web-player-diagnostic__player-card--primary'
                )
        ).toBe(true);
    });

    it('exposes the recommendation set and alternatives with native grouping semantics', () => {
        fixture.componentRef.setInput('recommendations', [
            recommendation('alternative-source', { priority: 'primary' }),
        ]);
        fixture.componentRef.setInput('alternativeSources', [source(1)]);
        fixture.detectChanges();

        const group = fixture.nativeElement.querySelector(
            '.web-player-diagnostic__recommendations'
        ) as HTMLElement;
        const alternatives = fixture.nativeElement.querySelector(
            '[data-test-id="playback-alternative-sources"]'
        ) as HTMLFieldSetElement;
        const legend = alternatives.firstElementChild as HTMLElement;

        expect(group.getAttribute('role')).toBe('group');
        expect(group.getAttribute('aria-label')).toBe(
            'Recommended recovery actions'
        );
        expect(legend.tagName).toBe('LEGEND');
        expect(legend.classList).toContain(
            'web-player-diagnostic__alternatives-title'
        );
        expect(legend.textContent).toContain('Try another source');
    });

    it('provides a high-contrast dark token contract to alternative source rows', () => {
        fixture.componentRef.setInput('recommendations', [
            recommendation('alternative-source', { priority: 'primary' }),
        ]);
        fixture.componentRef.setInput('alternativeSources', [source(1)]);
        fixture.detectChanges();

        const alternatives = fixture.nativeElement.querySelector(
            '[data-test-id="playback-alternative-sources"]'
        ) as HTMLFieldSetElement;
        const styles = getComputedStyle(alternatives);
        const token = (name: string): string =>
            styles.getPropertyValue(name).trim();
        const expectedTokens: Readonly<Record<string, string>> = {
            '--playback-diagnostic-source-surface': '#1a1a22',
            '--playback-diagnostic-source-foreground': '#eeeef2',
            '--playback-diagnostic-source-muted': '#b6b6c4',
            '--playback-diagnostic-source-accent': '#957bff',
            '--playback-diagnostic-source-accent-text': '#b9a8ff',
            '--playback-diagnostic-source-hover': '#24242e',
            '--playback-diagnostic-source-selected': '#2a2348',
            '--playback-diagnostic-source-border': '#6e6e82',
            '--playback-diagnostic-source-ok-foreground': '#4ade80',
            '--playback-diagnostic-source-ok-surface': '#16321f',
            '--playback-diagnostic-source-warn-foreground': '#f2b34a',
            '--playback-diagnostic-source-warn-surface': '#38290f',
            '--playback-diagnostic-source-bad-foreground': '#ff8a96',
            '--playback-diagnostic-source-bad-surface': '#3a1a20',
        };

        expect(alternatives.classList).toContain('dark-theme');
        for (const [name, value] of Object.entries(expectedTokens)) {
            expect(token(name)).toBe(value);
        }
        expect(PANEL_STYLE_SOURCE).toMatch(
            /--app-on-surface:\s*var\(--playback-diagnostic-source-foreground\)/
        );
        expect(PANEL_STYLE_SOURCE).toMatch(
            /--app-eyebrow-color:\s*var\(--playback-diagnostic-source-muted\)/
        );
        expect(PANEL_STYLE_SOURCE).toMatch(
            /--app-card-hover-bg:\s*var\(--playback-diagnostic-source-hover\)/
        );
        expect(PANEL_STYLE_SOURCE).toMatch(
            /--app-selection-surface:\s*var\(--playback-diagnostic-source-selected\)/
        );
        expect(PANEL_STYLE_SOURCE).toMatch(
            /--app-selection-color:\s*var\(--playback-diagnostic-source-accent\)/
        );
        expect(PANEL_STYLE_SOURCE).toMatch(
            /--app-selection-text-color:\s*var\(--playback-diagnostic-source-accent-text\)/
        );
        expect(PANEL_STYLE_SOURCE).toMatch(
            /--app-separator:\s*var\(--playback-diagnostic-source-border\)/
        );
        expect(PANEL_STYLE_SOURCE).toMatch(
            /--app-widget-bg:\s*var\(--playback-diagnostic-source-surface\)/
        );
        expect(PANEL_STYLE_SOURCE).toContain('--vod-source-ok-fg:');
        expect(PANEL_STYLE_SOURCE).toContain('--vod-source-warn-fg:');
        expect(PANEL_STYLE_SOURCE).toContain('--vod-source-bad-fg:');
        expect(PANEL_STYLE_SOURCE).toMatch(
            /web-player-diagnostic__alternatives app-vod-source-row[\s\S]*--vod-source-ok-fg:/
        );

        const color = (name: string): string => expectedTokens[name];
        const surface = color('--playback-diagnostic-source-surface');
        for (const foreground of [
            '--playback-diagnostic-source-foreground',
            '--playback-diagnostic-source-muted',
            '--playback-diagnostic-source-accent',
        ]) {
            expect(
                contrastRatio(color(foreground), surface)
            ).toBeGreaterThanOrEqual(4.5);
        }
        // « Playing », on the row of the source in use.
        expect(
            contrastRatio(
                color('--playback-diagnostic-source-accent-text'),
                color('--playback-diagnostic-source-selected')
            )
        ).toBeGreaterThanOrEqual(4.5);
        expect(
            contrastRatio(color('--playback-diagnostic-source-border'), surface)
        ).toBeGreaterThanOrEqual(3);
        for (const tone of ['ok', 'warn', 'bad']) {
            expect(
                contrastRatio(
                    color(`--playback-diagnostic-source-${tone}-foreground`),
                    color(`--playback-diagnostic-source-${tone}-surface`)
                )
            ).toBeGreaterThanOrEqual(4.5);
        }
    });

    it('disables recommendation buttons and source controls while pending', () => {
        fixture.componentRef.setInput('recommendations', [
            recommendation('retry', { priority: 'primary' }),
            recommendation('alternative-source'),
        ]);
        fixture.componentRef.setInput('alternativeSources', [source(1)]);
        fixture.componentRef.setInput('pending', true);
        fixture.detectChanges();

        const retry = fixture.nativeElement.querySelector(
            '[data-test-id="playback-retry"]'
        ) as HTMLButtonElement;
        const alternatives = fixture.nativeElement.querySelector(
            '[data-test-id="playback-alternative-sources"]'
        ) as HTMLFieldSetElement;
        const sourcePlay = fixture.nativeElement.querySelector(
            '.source-row__action--play'
        ) as HTMLButtonElement;

        expect(retry.disabled).toBe(true);
        expect(alternatives.disabled).toBe(true);
        expect(sourcePlay.matches(':disabled')).toBe(true);
    });

    it('bounds alternative sources to five and reports the hidden count', () => {
        fixture.componentRef.setInput('recommendations', [
            recommendation('alternative-source', { priority: 'primary' }),
        ]);
        fixture.componentRef.setInput(
            'alternativeSources',
            Array.from({ length: 7 }, (_, index) => source(index + 1))
        );
        fixture.detectChanges();

        expect(
            fixture.debugElement.queryAll(By.css('app-vod-source-row'))
        ).toHaveLength(5);
        expect(
            fixture.nativeElement.querySelector(
                '.web-player-diagnostic__alternatives-more'
            ).textContent
        ).toContain('2');
    });

    it('emits exact retry, source play, and source check requests', () => {
        const retries: void[] = [];
        const playedSources: string[] = [];
        const checkedSources: string[] = [];
        component.retryRequested.subscribe(() => retries.push(undefined));
        component.alternativeSourceRequested.subscribe((id) =>
            playedSources.push(id)
        );
        component.sourceCheckRequested.subscribe((id) =>
            checkedSources.push(id)
        );
        fixture.componentRef.setInput('recommendations', [
            recommendation('retry', { priority: 'primary' }),
            recommendation('alternative-source'),
        ]);
        fixture.componentRef.setInput('alternativeSources', [source(8)]);
        fixture.detectChanges();

        (
            fixture.nativeElement.querySelector(
                '[data-test-id="playback-retry"]'
            ) as HTMLButtonElement
        ).click();
        (
            fixture.nativeElement.querySelector(
                '.source-row__action--play'
            ) as HTMLButtonElement
        ).click();
        (
            fixture.nativeElement.querySelector(
                '.source-tag--action'
            ) as HTMLButtonElement
        ).click();

        expect(retries).toEqual([undefined]);
        expect(playedSources).toEqual(['playlist-8:xtream:8']);
        expect(checkedSources).toEqual(['playlist-8:xtream:8']);
    });

    it('copies a safe report and reports success or failure for the current diagnostic', () => {
        fixture.detectChanges();
        const button = fixture.debugElement.query(
            By.css('[data-test-id="playback-copy-diagnostic"]')
        );
        expect(button).not.toBeNull();
        const copy = button.injector.get(CdkCopyToClipboard);
        expect(JSON.parse(copy.text)).toMatchObject({
            app: 'Aurora',
            code: DIAGNOSTIC.code,
            // 3R-DIAG-SANS-CAUSE-F5: no probe here (as on the phone).
            providerProbe: 'unavailable',
        });
        expect(copy.text).not.toContain('example.com');
        copy.copied.emit(false);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.COPY_FAILED'
        );
        copy.copied.emit(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.REPORT_COPIED'
        );
        fixture.componentRef.setInput('diagnostic', {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.NetworkError,
        });
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).not.toContain(
            'PLAYBACK_DIAGNOSTICS.REPORT_COPIED'
        );
        expect(JSON.parse(copy.text).code).toBe('network-error');
    });

    it('always renders Copy URL, whose click is answered too, and Technical details', () => {
        // A provider's address carries the account: user name, then password.
        const streamUrl = 'https://tv.example/movie/user/secret/42.mkv';
        fixture.componentRef.setInput('playback', { ...PLAYBACK, streamUrl });
        fixture.detectChanges();

        const { injector, nativeElement: copy } = fixture.debugElement.query(
            By.css('[data-test-id="playback-copy-url"]')
        );
        const details = fixture.nativeElement.querySelector(
            '[data-test-id="playback-diagnostic-details"]'
        ) as HTMLDetailsElement;

        expect(copy.type).toBe('button');
        expect(copy.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.ACTION_COPY_URL'
        );
        // DEFAUT-BULLE-MONTRE-MOT-DE-PASSE-F8: the bubble says what the
        // button does; only the clipboard gets the address, whole.
        const bubble = injector.get(MatTooltip).message;
        expect(bubble).toBe('PORTALS.COPY_STREAM_URL');
        const copyUrl = injector.get(CdkCopyToClipboard);
        expect(copyUrl.text).toBe(streamUrl);
        copyUrl.copied.emit(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain(
            'PORTALS.STREAM_URL_COPIED'
        );
        expect(details).not.toBeNull();
        expect(details.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.DETAILS_SUMMARY'
        );
    });

    it('uses runtime capability for browser-access guidance without implying an external action', () => {
        const browserIssue: PlaybackDiagnostic = {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.BrowserAccessError,
        };
        fixture.componentRef.setInput('diagnostic', browserIssue);
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('recommendations', []);
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.INLINE_FAILURE_TITLE'
        );
        expect(fixture.nativeElement.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.BROWSER_ACCESS_ERROR.DESCRIPTION'
        );
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="playback-fallback-mpv"], [data-test-id="playback-fallback-vlc"]'
            )
        ).toBeNull();
    });

    it('uses PWA browser-access guidance away from the PC (phone or browser)', () => {
        fixture.componentRef.setInput('diagnostic', {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.BrowserAccessError,
        });
        fixture.componentRef.setInput('isDesktop', false);
        fixture.componentRef.setInput('recommendations', []);
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.INLINE_FAILURE_TITLE'
        );
        expect(fixture.nativeElement.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.BROWSER_ACCESS_ERROR.PWA_DESCRIPTION'
        );
    });

    // 3R-LECTEURS-HTML5-SEUL-F5 (U1): « uses a native headline only when an
    // external player is ranked » left — no offer names MPV or VLC, so the
    // « MPV or VLC below » headline (NATIVE_FALLBACK_TITLE) is never said.
    it('never says the « MPV or VLC below » headline', () => {
        fixture.componentRef.setInput('diagnostic', {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.BrowserAccessError,
        });
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('recommendations', [
            recommendation('alternative-source', { priority: 'primary' }),
        ]);
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.INLINE_FAILURE_TITLE'
        );
        expect(fixture.nativeElement.textContent).not.toContain(
            'PLAYBACK_DIAGNOSTICS.NATIVE_FALLBACK_TITLE'
        );
        expect(fixture.nativeElement.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.BROWSER_ACCESS_ERROR.DESCRIPTION'
        );
    });

    it('keeps the retry headline when retrying is ranked first (9b)', () => {
        fixture.componentRef.setInput('diagnostic', {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.NetworkError,
        });
        fixture.componentRef.setInput('isDesktop', true);
        // U1: an MPV offer stood under « Réessayer » here — none can now.
        fixture.componentRef.setInput('recommendations', [
            recommendation('retry', { priority: 'primary' }),
            recommendation('alternative-source'),
        ]);
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.INLINE_FAILURE_TITLE'
        );
        expect(fixture.nativeElement.textContent).not.toContain(
            'PLAYBACK_DIAGNOSTICS.NATIVE_FALLBACK_TITLE'
        );
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="playback-fallback-mpv"], [data-test-id="playback-fallback-vlc"]'
            )
        ).toBeNull();
    });

    it('uses a neutral headline for untransferable DRM without a ranked external target', () => {
        fixture.componentRef.setInput('diagnostic', {
            ...DIAGNOSTIC,
            code: PlaybackDiagnosticCode.DrmOrEncryption,
        });
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('playbackExternallyTransferable', false);
        fixture.componentRef.setInput('recommendations', [
            recommendation('alternative-source', { priority: 'primary' }),
        ]);
        fixture.componentRef.setInput('alternativeSources', [source(1)]);
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.UNTRANSFERABLE_FAILURE_TITLE'
        );
        expect(fixture.nativeElement.textContent).not.toContain(
            'PLAYBACK_DIAGNOSTICS.NATIVE_FALLBACK_TITLE'
        );
    });

    it('wraps long translated action labels instead of ellipsizing them', () => {
        fixture.componentRef.setInput('recommendations', [
            recommendation('retry', { priority: 'primary' }),
        ]);
        fixture.detectChanges();

        const labels = Array.from(
            fixture.nativeElement.querySelectorAll(
                '.web-player-diagnostic__player-label'
            ) as NodeListOf<HTMLElement>
        );

        expect(labels).toHaveLength(1);
        for (const label of labels) {
            const styles = getComputedStyle(label);
            expect(styles.whiteSpace).not.toBe('nowrap');
            expect(styles.overflowWrap).toBe('anywhere');
            expect(styles.textOverflow).not.toBe('ellipsis');
            expect(styles.overflow).not.toBe('hidden');
        }
    });

    it('wraps a long translated reason without clipping', () => {
        TestBed.inject(TranslateService).setTranslation(
            'en',
            {
                PLAYBACK_DIAGNOSTICS: {
                    REASON_RETRY_TRANSIENT_FAILURE:
                        'This failure may be temporary, so trying the same stream again in a moment is worth it before changing anything else.',
                },
            },
            true
        );
        fixture.componentRef.setInput('recommendations', [
            recommendation('retry', { priority: 'primary' }),
        ]);
        fixture.detectChanges();

        const hints = Array.from(
            fixture.nativeElement.querySelectorAll(
                '.web-player-diagnostic__player-hint'
            ) as NodeListOf<HTMLElement>
        );

        expect(hints).toHaveLength(1);
        expect(hints[0].textContent).toContain(
            'trying the same stream again in a moment is worth it'
        );
        for (const hint of hints) {
            const styles = getComputedStyle(hint);
            expect(styles.whiteSpace).toBe('normal');
            expect(styles.overflowWrap).toBe('anywhere');
            expect(styles.textOverflow).toBe('clip');
            expect(styles.overflow).not.toBe('hidden');
        }
    });

    // 3R-ECRANS-IPTVNATOR-TOUS-SUPPRIMER-OU-REFAIRE-F5 (Hugo, 19 Dec 2026
    // at 01:12: IPTVnator's screens, « soit les supprimer, ou les refaire »).
    it('draws an offer as a pill, its hint under it, both inside the button', () => {
        fixture.componentRef.setInput('recommendations', [
            recommendation('retry', { priority: 'primary' }),
        ]);
        fixture.detectChanges();

        const retry = fixture.nativeElement.querySelector(
            '[data-test-id="playback-retry"]'
        ) as HTMLButtonElement;
        const [pill, hint] = Array.from(retry.children);

        expect(retry.children).toHaveLength(2);
        expect(pill.className).toBe('web-player-diagnostic__player-pill');
        expect(pill.querySelector('mat-icon')).not.toBeNull();
        expect(
            pill.querySelector('.web-player-diagnostic__player-label')
        ).not.toBeNull();
        expect(hint.className).toBe('web-player-diagnostic__player-hint');
        // Without it, Windows draws the button in its own typeface.
        expect(PANEL_STYLE_SOURCE).toMatch(
            /\.web-player-diagnostic__player-card \{[^}]*font: inherit;/
        );
        expect(PANEL_STYLE_SOURCE).toMatch(
            /player-card--primary:hover\s+\.web-player-diagnostic__player-pill \{[^}]*background: var\(--app-chosen-bg, #6a5cff\);/
        );
    });

    it('covers the player for good: no see-through background over its loading ring', () => {
        const panel = /\.web-player-diagnostic \{([^}]*)\}/.exec(
            PANEL_STYLE_SOURCE
        )?.[1];

        expect(panel).toMatch(/\),\s*#0b0b0f;/);
        expect(panel).toContain('text-align: center');
    });

    it('says « copied » on a line of its own, always there for a screen reader, empty until then', () => {
        fixture.detectChanges();
        const status = fixture.nativeElement.querySelector(
            '[data-test-id="playback-copy-diagnostic-status"]'
        ) as HTMLElement;
        const utilities = fixture.nativeElement.querySelector(
            '.web-player-diagnostic__utilities'
        ) as HTMLElement;

        expect(status.getAttribute('aria-live')).toBe('polite');
        expect(status.previousElementSibling).toBe(utilities);
        expect(status.children).toHaveLength(0);
        const buttons = utilities.children.length;

        fixture.debugElement
            .query(By.css('[data-test-id="playback-copy-diagnostic"]'))
            .injector.get(CdkCopyToClipboard)
            .copied.emit(true);
        fixture.detectChanges();

        expect(status.isConnected).toBe(true);
        expect(status.querySelector('span')?.textContent).toBe(
            'PLAYBACK_DIAGNOSTICS.REPORT_COPIED'
        );
        // Nothing joins the buttons' row, so nothing moves under the pointer.
        expect(utilities.children).toHaveLength(buttons);
    });

    it('uses native focus order without autofocus or a focus trap', () => {
        fixture.componentRef.setInput('recommendations', [
            recommendation('retry', { priority: 'primary' }),
        ]);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('[autofocus], [cdkTrapFocus]')
        ).toBeNull();
        expect(document.activeElement).not.toBe(
            fixture.nativeElement.querySelector(
                '[data-test-id="playback-retry"]'
            )
        );
    });

    it('declares focus, container-query, and drag-region CSS contracts for browser integration', () => {
        const styles = PANEL_STYLE_SOURCE;

        expect(styles).toContain(
            '.web-player-diagnostic__player-card:focus-visible'
        );
        // The ring goes round the pill, in the app's violet.
        expect(styles).toMatch(
            /__player-card:focus-visible\s+\.web-player-diagnostic__player-pill,[^{]*\{\s*outline: 2px solid var\(--app-focus-ring\);/
        );
        expect(styles).toContain('--app-focus-ring: #957bff;');
        expect(styles).toContain(
            '@container playback-diagnostic (max-width: 520px)'
        );
        expect(styles).toContain(
            '@container playback-diagnostic (max-height: 560px)'
        );
        expect(styles).toMatch(
            /\.web-player-diagnostic__recommendations \{[^}]*flex-wrap: wrap;[^}]*justify-content: center;/
        );
        expect(styles).toContain('min-width: 0');
        expect(styles).toContain('overflow-wrap: anywhere');
        expect(styles).toContain('app-region: no-drag');
    });
});
