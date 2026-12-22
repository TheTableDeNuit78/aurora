import {
    InlinePlaybackPlayer,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from './diagnostics/playback-diagnostics.model';
import {
    PlaybackEngineFamily,
    PlaybackRecommendationReason,
    PlaybackSourceKind,
    type PlaybackRecommendation,
    type PlaybackRecommendationContext,
    type PlaybackRecommendationPriority,
    type PlaybackRecommendationTarget,
    type PlaybackTargetCapability,
} from './playback-recommendation.model';
import { createPlaybackCapabilityIndex } from './playback-recommendation-capabilities';
import { recommendPlaybackRecovery } from './playback-recommendation-policy';
import { createPlaybackTargetCapabilities } from './playback-target-capabilities';

interface ContextOptions {
    readonly diagnostic?: PlaybackDiagnostic;
    readonly code?: PlaybackDiagnosticCode;
    readonly sourceKind?: PlaybackSourceKind;
    readonly activeTarget?: PlaybackRecommendationTarget;
    readonly targetCapabilities?: readonly PlaybackTargetCapability[];
    readonly managedExternalPlayersAvailable?: boolean;
    readonly drm?: 'none' | 'untransferable';
    readonly externalTransferable?: boolean;
    readonly alternativeSourceCount?: number;
}

function diagnostic(code: PlaybackDiagnosticCode): PlaybackDiagnostic {
    return {
        code,
        source: PlaybackDiagnosticSource.Source,
        sourceUrl: 'https://example.com/stream',
        container: '',
        audioCodecs: [],
        videoCodecs: [],
    };
}

function context(options: ContextOptions = {}): PlaybackRecommendationContext {
    const sourceKind = options.sourceKind ?? PlaybackSourceKind.Hls;
    return {
        diagnostic:
            options.diagnostic ??
            diagnostic(
                options.code ?? PlaybackDiagnosticCode.UnknownPlaybackError
            ),
        activeTarget: options.activeTarget ?? InlinePlaybackPlayer.Html5,
        targetCapabilities:
            options.targetCapabilities ??
            createPlaybackTargetCapabilities({
                sourceKind,
                managedExternalPlayersAvailable:
                    options.managedExternalPlayersAvailable ?? true,
            }),
        source: {
            kind: sourceKind,
            isLive: false,
            drm: options.drm ?? 'none',
            externalTransferable: options.externalTransferable ?? true,
        },
        alternativeSourceCount: options.alternativeSourceCount ?? 1,
    };
}

function unsupportedShakaBrowserDiagnostic(): PlaybackDiagnostic {
    return {
        ...diagnostic(PlaybackDiagnosticCode.UnknownPlaybackError),
        source: PlaybackDiagnosticSource.Shaka,
        container: 'mpd',
        mimeType: 'application/dash+xml',
        runtimeSupport: 'shaka-browser-unsupported',
    };
}

function retry(
    reason: PlaybackRecommendationReason,
    priority: PlaybackRecommendationPriority = 'primary'
): PlaybackRecommendation {
    return { action: 'retry', reason, priority };
}

function alternative(
    priority: PlaybackRecommendationPriority = 'secondary'
): PlaybackRecommendation {
    return {
        action: 'alternative-source',
        reason: PlaybackRecommendationReason.AlternativeSourceAvailable,
        priority,
    };
}

/** « Réessayer » after another source, for a failure the same source repeats. */
function retryAfterAlternative(): PlaybackRecommendation {
    return retry(PlaybackRecommendationReason.RetryUnknownFailure, 'secondary');
}

function untrustedCapabilityMatrix(
    entry: unknown
): readonly PlaybackTargetCapability[] {
    return Object.freeze([
        ...createPlaybackTargetCapabilities({
            sourceKind: PlaybackSourceKind.Hls,
            managedExternalPlayersAvailable: true,
        }),
        entry,
    ]) as readonly PlaybackTargetCapability[];
}

function sparseCapabilityMatrix(): readonly PlaybackTargetCapability[] {
    const capabilities: unknown[] = [
        ...createPlaybackTargetCapabilities({
            sourceKind: PlaybackSourceKind.Hls,
            managedExternalPlayersAvailable: true,
        }),
    ];
    capabilities.length += 1;
    return Object.freeze(capabilities) as readonly PlaybackTargetCapability[];
}

describe('recommendPlaybackRecovery', () => {
    it.each([
        {
            name: 'network error',
            input: () => context({ code: PlaybackDiagnosticCode.NetworkError }),
            expected: [
                retry(PlaybackRecommendationReason.RetryTransientFailure),
                alternative(),
            ],
        },
        {
            name: 'unknown playback error',
            input: () =>
                context({
                    code: PlaybackDiagnosticCode.UnknownPlaybackError,
                }),
            expected: [
                retry(PlaybackRecommendationReason.RetryUnknownFailure),
                alternative(),
            ],
        },
        {
            name: 'browser access error',
            input: () =>
                context({ code: PlaybackDiagnosticCode.BrowserAccessError }),
            expected: [alternative('primary'), retryAfterAlternative()],
        },
        {
            name: 'unsupported codec',
            input: () =>
                context({ code: PlaybackDiagnosticCode.UnsupportedCodec }),
            expected: [alternative('primary'), retryAfterAlternative()],
        },
        {
            name: 'unsupported container',
            input: () =>
                context({
                    code: PlaybackDiagnosticCode.UnsupportedContainer,
                }),
            expected: [alternative('primary'), retryAfterAlternative()],
        },
        {
            // C318 c: the HTML5 player is the one inline engine — no other
            // inline player is offered (Video.js's VHS was the other one),
            // and no MPV or VLC either: HTML5 is the only player (P18).
            name: 'HLS hls.js decode error on HTML5',
            input: () =>
                context({
                    code: PlaybackDiagnosticCode.MediaDecodeError,
                    sourceKind: PlaybackSourceKind.Hls,
                    activeTarget: InlinePlaybackPlayer.Html5,
                }),
            expected: [alternative('primary'), retryAfterAlternative()],
        },
        ...[PlaybackSourceKind.MpegTs, PlaybackSourceKind.Native].map(
            (sourceKind) => ({
                name: `${sourceKind} decode error`,
                input: () =>
                    context({
                        code: PlaybackDiagnosticCode.MediaDecodeError,
                        sourceKind,
                    }),
                expected: [alternative('primary'), retryAfterAlternative()],
            })
        ),
        {
            name: 'DASH decode error',
            input: () =>
                context({
                    code: PlaybackDiagnosticCode.MediaDecodeError,
                    sourceKind: PlaybackSourceKind.Dash,
                    activeTarget: InlinePlaybackPlayer.Html5,
                }),
            expected: [alternative('primary'), retryAfterAlternative()],
        },
        {
            name: 'untransferable DASH DRM error',
            input: () =>
                context({
                    code: PlaybackDiagnosticCode.DrmOrEncryption,
                    sourceKind: PlaybackSourceKind.Dash,
                    activeTarget: InlinePlaybackPlayer.Html5,
                    drm: 'untransferable',
                }),
            expected: [alternative('primary')],
        },
    ])(
        'returns exact ordered recommendations for $name',
        ({ input, expected }) => {
            expect(recommendPlaybackRecovery(input())).toEqual(expected);
        }
    );

    it('promotes the first surviving result and marks later results secondary', () => {
        expect(
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.UnsupportedCodec,
                    alternativeSourceCount: 0,
                })
            )
        ).toEqual([retry(PlaybackRecommendationReason.RetryUnknownFailure)]);
        expect(
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.UnsupportedCodec,
                })
            )
        ).toEqual([alternative('primary'), retryAfterAlternative()]);
    });

    // The cap of three (slice(0, 3) in recommendPlaybackRecovery) is now a
    // guard no case reaches: since 3R-LECTEURS-HTML5-SEUL-F5 none offers more
    // than two choices (the cut stream's four candidates lost MPV and VLC), so
    // no test can cover it through recommendPlaybackRecovery.

    it.each([
        {
            code: PlaybackDiagnosticCode.MediaDecodeError,
            expected: [alternative('primary'), retryAfterAlternative()],
        },
        {
            code: PlaybackDiagnosticCode.DrmOrEncryption,
            expected: [alternative('primary')],
        },
    ])(
        'C318 c: $code offers no inline player, without MPV or VLC',
        ({ code, expected }) => {
            expect(
                recommendPlaybackRecovery(
                    context({ code, managedExternalPlayersAvailable: false })
                )
            ).toEqual(expected);
        }
    );

    it('fails closed when the active HTML5 capability is unavailable', () => {
        const targetCapabilities = createPlaybackTargetCapabilities({
            sourceKind: PlaybackSourceKind.Hls,
            managedExternalPlayersAvailable: true,
        }).map((capability) =>
            capability.kind === 'inline' &&
            capability.target === InlinePlaybackPlayer.Html5
                ? { ...capability, available: false }
                : capability
        );

        expect(
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.MediaDecodeError,
                    targetCapabilities,
                })
            )
        ).toEqual([
            retry(PlaybackRecommendationReason.RetryUnknownFailure),
            alternative(),
        ]);
    });

    it('offers another source, then « Réessayer », and no external player, for exact clear DASH browser-support evidence', () => {
        expect(
            recommendPlaybackRecovery(
                context({
                    diagnostic: unsupportedShakaBrowserDiagnostic(),
                    sourceKind: PlaybackSourceKind.Dash,
                    activeTarget: InlinePlaybackPlayer.Html5,
                })
            )
        ).toEqual([alternative('primary'), retryAfterAlternative()]);
    });

    it.each([
        {
            name: 'PWA runtime',
            options: { managedExternalPlayersAvailable: false },
        },
        {
            name: 'untransferable ClearKey DRM',
            options: { drm: 'untransferable' as const },
        },
    ])(
        'offers another source, then « Réessayer », for DASH browser-support evidence in $name',
        ({ options }) => {
            expect(
                recommendPlaybackRecovery(
                    context({
                        diagnostic: unsupportedShakaBrowserDiagnostic(),
                        sourceKind: PlaybackSourceKind.Dash,
                        activeTarget: InlinePlaybackPlayer.Html5,
                        ...options,
                    })
                )
            ).toEqual([alternative('primary'), retryAfterAlternative()]);
        }
    );

    it.each([
        {
            name: 'browser-support evidence on an HLS source',
            evidence: unsupportedShakaBrowserDiagnostic(),
            sourceKind: PlaybackSourceKind.Hls,
        },
        {
            name: 'a non-Shaka diagnostic',
            evidence: {
                ...unsupportedShakaBrowserDiagnostic(),
                source: PlaybackDiagnosticSource.Native,
            },
            sourceKind: PlaybackSourceKind.Dash,
        },
        {
            name: 'no runtime-support evidence',
            evidence: {
                ...unsupportedShakaBrowserDiagnostic(),
                runtimeSupport: undefined,
            },
            sourceKind: PlaybackSourceKind.Dash,
        },
    ])(
        'treats $name as an unknown failure (« Réessayer » first)',
        ({ evidence, sourceKind }) => {
            expect(
                recommendPlaybackRecovery(
                    context({
                        diagnostic: evidence,
                        sourceKind,
                        activeTarget: InlinePlaybackPlayer.Html5,
                    })
                )
            ).toEqual([
                retry(PlaybackRecommendationReason.RetryUnknownFailure),
                alternative(),
            ]);
        }
    );

    it('gives a DRM error with DASH browser-support evidence another source alone, never « Réessayer »', () => {
        expect(
            recommendPlaybackRecovery(
                context({
                    diagnostic: {
                        ...unsupportedShakaBrowserDiagnostic(),
                        code: PlaybackDiagnosticCode.DrmOrEncryption,
                    },
                    sourceKind: PlaybackSourceKind.Dash,
                    activeTarget: InlinePlaybackPlayer.Html5,
                })
            )
        ).toEqual([alternative('primary')]);
    });

    it('ignores capability array order', () => {
        const targetCapabilities = [
            ...createPlaybackTargetCapabilities({
                sourceKind: PlaybackSourceKind.Hls,
                managedExternalPlayersAvailable: true,
            }),
        ].reverse();

        const input = context({
            code: PlaybackDiagnosticCode.MediaDecodeError,
            targetCapabilities,
        });
        // The reversed matrix is still a valid one: an index refusing it
        // would take the unusable-list branch (« Réessayer » first).
        expect(createPlaybackCapabilityIndex(input)).not.toBeNull();
        expect(recommendPlaybackRecovery(input)).toEqual([
            alternative('primary'),
            retryAfterAlternative(),
        ]);
    });

    it.each(['none', 'untransferable'] as const)(
        'offers only another source (no « Réessayer », no external player) for a DRM error when drm is %s',
        (drm) => {
            expect(
                recommendPlaybackRecovery(
                    context({
                        code: PlaybackDiagnosticCode.DrmOrEncryption,
                        drm,
                    })
                )
            ).toEqual([alternative('primary')]);
        }
    );

    it('offers only another source for a DRM error even with an unusable capability list', () => {
        const input = context({
            code: PlaybackDiagnosticCode.DrmOrEncryption,
            sourceKind: PlaybackSourceKind.Unknown,
        });

        // An unknown source kind leaves HTML5 unavailable: no usable index.
        expect(createPlaybackCapabilityIndex(input)).toBeNull();
        expect(recommendPlaybackRecovery(input)).toEqual([
            alternative('primary'),
        ]);
        expect(
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.DrmOrEncryption,
                    sourceKind: PlaybackSourceKind.Unknown,
                    alternativeSourceCount: 0,
                })
            )
        ).toEqual([]);
    });

    it.each([false, true])(
        'offers another source, then « Réessayer », and no external player, when externalTransferable is %s',
        (externalTransferable) => {
            expect(
                recommendPlaybackRecovery(
                    context({
                        code: PlaybackDiagnosticCode.UnsupportedContainer,
                        externalTransferable,
                    })
                )
            ).toEqual([alternative('primary'), retryAfterAlternative()]);
        }
    );

    it.each([false, true])(
        'offers another source, then « Réessayer », and no external player, when managedExternalPlayersAvailable is %s',
        (managedExternalPlayersAvailable) => {
            expect(
                recommendPlaybackRecovery(
                    context({
                        code: PlaybackDiagnosticCode.BrowserAccessError,
                        managedExternalPlayersAvailable,
                    })
                )
            ).toEqual([alternative('primary'), retryAfterAlternative()]);
        }
    );

    it.each([
        {
            name: 'missing',
            capabilities: () =>
                createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Hls,
                    managedExternalPlayersAvailable: true,
                }).filter(
                    (capability) =>
                        capability.target !== InlinePlaybackPlayer.Html5
                ),
        },
        {
            name: 'duplicate',
            capabilities: () => [
                ...createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Hls,
                    managedExternalPlayersAvailable: true,
                }),
                {
                    kind: 'inline' as const,
                    target: InlinePlaybackPlayer.Html5,
                    available: true,
                    engineFamily: null,
                },
            ],
        },
        {
            name: 'unavailable',
            capabilities: () =>
                createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Unknown,
                    managedExternalPlayersAvailable: true,
                }),
        },
        {
            name: 'null-family',
            capabilities: () => [
                {
                    kind: 'inline' as const,
                    target: InlinePlaybackPlayer.Html5,
                    available: true,
                    engineFamily: null,
                },
                ...createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Hls,
                    managedExternalPlayersAvailable: true,
                }).slice(1),
            ],
        },
    ])(
        'fails closed for a $name active inline capability',
        ({ capabilities }) => {
            expect(
                recommendPlaybackRecovery(
                    context({
                        code: PlaybackDiagnosticCode.MediaDecodeError,
                        targetCapabilities: capabilities(),
                    })
                )
            ).toEqual([
                retry(PlaybackRecommendationReason.RetryUnknownFailure),
                alternative(),
            ]);
        }
    );

    it.each([
        {
            name: 'duplicate MPV availability records',
            sourceKind: PlaybackSourceKind.Hls,
            activeTarget: InlinePlaybackPlayer.Html5,
            capabilities: () => [
                ...createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Hls,
                    managedExternalPlayersAvailable: true,
                }),
                {
                    kind: 'external' as const,
                    target: 'mpv' as const,
                    available: false,
                },
            ],
        },
        {
            name: 'duplicate inline records with contradictory family and availability',
            sourceKind: PlaybackSourceKind.Hls,
            activeTarget: InlinePlaybackPlayer.Html5,
            capabilities: () => [
                ...createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Hls,
                    managedExternalPlayersAvailable: true,
                }),
                {
                    kind: 'inline' as const,
                    target: InlinePlaybackPlayer.Html5,
                    available: false,
                    engineFamily: PlaybackEngineFamily.MpegTsJs,
                },
            ],
        },
        {
            name: 'wrong target and kind pairing',
            sourceKind: PlaybackSourceKind.Hls,
            activeTarget: InlinePlaybackPlayer.Html5,
            capabilities: () => [
                ...createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Hls,
                    managedExternalPlayersAvailable: true,
                }).filter((capability) => capability.target !== 'mpv'),
                {
                    kind: 'inline',
                    target: 'mpv',
                    available: true,
                    engineFamily: PlaybackEngineFamily.HlsJs,
                } as unknown as PlaybackTargetCapability,
            ],
        },
        {
            name: 'missing canonical target record',
            sourceKind: PlaybackSourceKind.Hls,
            activeTarget: InlinePlaybackPlayer.Html5,
            capabilities: () =>
                createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Hls,
                    managedExternalPlayersAvailable: true,
                }).filter((capability) => capability.target !== 'vlc'),
        },
        {
            name: 'future target record',
            sourceKind: PlaybackSourceKind.Hls,
            activeTarget: InlinePlaybackPlayer.Html5,
            capabilities: () => [
                ...createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Hls,
                    managedExternalPlayersAvailable: true,
                }),
                {
                    kind: 'external',
                    target: 'future-player',
                    available: true,
                } as unknown as PlaybackTargetCapability,
            ],
        },
        {
            name: 'future engine family',
            sourceKind: PlaybackSourceKind.Hls,
            activeTarget: InlinePlaybackPlayer.Html5,
            capabilities: () =>
                createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Hls,
                    managedExternalPlayersAvailable: true,
                }).map((capability) =>
                    capability.kind === 'inline' &&
                    capability.target === InlinePlaybackPlayer.Html5
                        ? ({
                              ...capability,
                              engineFamily: 'future-family',
                          } as unknown as PlaybackTargetCapability)
                        : capability
                ),
        },
        {
            name: 'source kind and engine family mismatch',
            sourceKind: PlaybackSourceKind.Hls,
            activeTarget: InlinePlaybackPlayer.Html5,
            capabilities: () =>
                createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Hls,
                    managedExternalPlayersAvailable: true,
                }).map((capability) =>
                    capability.kind === 'inline' &&
                    capability.target === InlinePlaybackPlayer.Html5
                        ? {
                              ...capability,
                              engineFamily: PlaybackEngineFamily.Shaka,
                          }
                        : capability
                ),
        },
        {
            name: 'available null-family path',
            sourceKind: PlaybackSourceKind.Unknown,
            activeTarget: InlinePlaybackPlayer.Html5,
            capabilities: () =>
                createPlaybackTargetCapabilities({
                    sourceKind: PlaybackSourceKind.Unknown,
                    managedExternalPlayersAvailable: true,
                }).map((capability) =>
                    capability.kind === 'inline' &&
                    capability.target === InlinePlaybackPlayer.Html5
                        ? { ...capability, available: true }
                        : capability
                ),
        },
    ])(
        'fails closed for $name in the complete capability context',
        ({ sourceKind, activeTarget, capabilities }) => {
            expect(
                recommendPlaybackRecovery(
                    context({
                        code: PlaybackDiagnosticCode.MediaDecodeError,
                        sourceKind,
                        activeTarget,
                        targetCapabilities: capabilities(),
                    })
                )
            ).toEqual([
                retry(PlaybackRecommendationReason.RetryUnknownFailure),
                alternative(),
            ]);
        }
    );

    it('omits an unavailable alternative when capability validation fails', () => {
        const targetCapabilities = [
            ...createPlaybackTargetCapabilities({
                sourceKind: PlaybackSourceKind.Hls,
                managedExternalPlayersAvailable: true,
            }),
            {
                kind: 'external' as const,
                target: 'mpv' as const,
                available: false,
            },
        ];

        expect(
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.UnsupportedCodec,
                    targetCapabilities,
                    alternativeSourceCount: 0,
                })
            )
        ).toEqual([retry(PlaybackRecommendationReason.RetryUnknownFailure)]);
    });

    it.each([
        ['null', null],
        ['undefined', undefined],
        ['number', 42],
        ['string', 'invalid-capability'],
        ['boolean', true],
    ])('fails closed for a %s capability entry', (_name, entry) => {
        const targetCapabilities = untrustedCapabilityMatrix(entry);

        expect(
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.MediaDecodeError,
                    targetCapabilities,
                })
            )
        ).toEqual([
            retry(PlaybackRecommendationReason.RetryUnknownFailure),
            alternative(),
        ]);
    });

    it('fails closed for a sparse capability array without mutating it', () => {
        const targetCapabilities = sparseCapabilityMatrix();
        const keysBefore = Object.keys(targetCapabilities);
        const lengthBefore = targetCapabilities.length;

        expect(
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.MediaDecodeError,
                    targetCapabilities,
                })
            )
        ).toEqual([
            retry(PlaybackRecommendationReason.RetryUnknownFailure),
            alternative(),
        ]);
        expect(Object.keys(targetCapabilities)).toEqual(keysBefore);
        expect(targetCapabilities).toHaveLength(lengthBefore);
    });

    it.each([
        PlaybackDiagnosticCode.NetworkError,
        PlaybackDiagnosticCode.UnknownPlaybackError,
    ])('keeps %s total with malformed capabilities', (code) => {
        expect(
            recommendPlaybackRecovery(
                context({
                    code,
                    targetCapabilities: untrustedCapabilityMatrix(null),
                })
            )
        ).toEqual([
            retry(
                code === PlaybackDiagnosticCode.NetworkError
                    ? PlaybackRecommendationReason.RetryTransientFailure
                    : PlaybackRecommendationReason.RetryUnknownFailure
            ),
            alternative(),
        ]);
    });

    it('fails closed when the active capability is external', () => {
        expect(
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.UnsupportedCodec,
                    activeTarget: 'mpv',
                })
            )
        ).toEqual([
            retry(PlaybackRecommendationReason.RetryUnknownFailure),
            alternative(),
        ]);
    });

    it.each([Number.NaN, Number.POSITIVE_INFINITY, 0.5, 0, -1])(
        'omits alternative source when its count is invalid or non-positive: %s',
        (alternativeSourceCount) => {
            expect(
                recommendPlaybackRecovery(
                    context({
                        code: PlaybackDiagnosticCode.NetworkError,
                        alternativeSourceCount,
                    })
                )
            ).toEqual([
                retry(PlaybackRecommendationReason.RetryTransientFailure),
            ]);
        }
    );

    it('includes alternative source for a positive safe integer count', () => {
        expect(
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.NetworkError,
                    alternativeSourceCount: Number.MAX_SAFE_INTEGER,
                })
            )
        ).toEqual([
            retry(PlaybackRecommendationReason.RetryTransientFailure),
            alternative(),
        ]);
    });

    it('does not mutate capability inputs', () => {
        const targetCapabilities = Object.freeze(
            createPlaybackTargetCapabilities({
                sourceKind: PlaybackSourceKind.Hls,
                managedExternalPlayersAvailable: true,
            }).map((capability) => Object.freeze({ ...capability }))
        );
        const capabilitiesBefore = targetCapabilities.map((capability) => ({
            ...capability,
        }));

        const first = recommendPlaybackRecovery(
            context({
                code: PlaybackDiagnosticCode.MediaDecodeError,
                targetCapabilities,
            })
        );
        const second = recommendPlaybackRecovery(
            context({
                code: PlaybackDiagnosticCode.MediaDecodeError,
                targetCapabilities,
            })
        );

        expect(targetCapabilities).toEqual(capabilitiesBefore);
        expect(second).toEqual(first);
        expect(second).not.toBe(first);
        expect(second[0]).not.toBe(first[0]);
    });

    it('handles unknown source kinds without throwing', () => {
        expect(() =>
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.MediaDecodeError,
                    sourceKind: PlaybackSourceKind.Unknown,
                })
            )
        ).not.toThrow();
        expect(
            recommendPlaybackRecovery(
                context({
                    code: PlaybackDiagnosticCode.MediaDecodeError,
                    sourceKind: PlaybackSourceKind.Unknown,
                })
            )
        ).toEqual([
            retry(PlaybackRecommendationReason.RetryUnknownFailure),
            alternative(),
        ]);
    });

    it('handles future diagnostic codes with the safe default', () => {
        const unknownDiagnostic = {
            ...diagnostic(PlaybackDiagnosticCode.UnknownPlaybackError),
            code: 'future-playback-error',
        } as unknown as PlaybackDiagnostic;
        const input = {
            ...context(),
            diagnostic: unknownDiagnostic,
        };

        expect(() => recommendPlaybackRecovery(input)).not.toThrow();
        expect(recommendPlaybackRecovery(input)).toEqual([
            retry(PlaybackRecommendationReason.RetryUnknownFailure),
            alternative(),
        ]);
    });
});

// 3R-LECTEURS-HTML5-SEUL-F5 (Hugo, 3 Dec 2026 at 14:03: « On garde que
// HTML5 […] Pas besoin d'un lecteur tiers »): the recovery policy never
// offers MPV or VLC. withExternalPlayers pins the context they used to come
// from (both managed players available, a transferable source, no DRM);
// each code-specific case also carries the player-oriented evidence, and
// the last one sweeps every diagnostic code.
describe('recommendPlaybackRecovery without MPV or VLC', () => {
    const summary = (recoveryContext: PlaybackRecommendationContext) =>
        recommendPlaybackRecovery(recoveryContext).map((r) =>
            r.action === 'player' ? r.target : r.action
        );

    function withExternalPlayers(
        options: ContextOptions
    ): PlaybackRecommendationContext {
        return context({
            ...options,
            managedExternalPlayersAvailable: true,
            externalTransferable: true,
            drm: 'none',
        });
    }

    it.each([
        {
            name: 'an unsupported codec',
            code: PlaybackDiagnosticCode.UnsupportedCodec,
        },
        {
            name: 'an unsupported container',
            code: PlaybackDiagnosticCode.UnsupportedContainer,
        },
        {
            name: 'a decode error',
            code: PlaybackDiagnosticCode.MediaDecodeError,
        },
        {
            name: 'a browser access error',
            code: PlaybackDiagnosticCode.BrowserAccessError,
        },
    ])('offers another source, then « Réessayer », for $name', ({ code }) => {
        const withAlternatives = (alternativeSourceCount: number) =>
            withExternalPlayers({ code, alternativeSourceCount });

        expect(summary(withAlternatives(2))).toEqual([
            'alternative-source',
            'retry',
        ]);
        expect(
            recommendPlaybackRecovery(withAlternatives(2)).map(
                (r) => r.priority
            )
        ).toEqual(['primary', 'secondary']);
        expect(summary(withAlternatives(0))).toEqual(['retry']);
        expect(recommendPlaybackRecovery(withAlternatives(0))).toEqual([
            retry(PlaybackRecommendationReason.RetryUnknownFailure),
        ]);
        expect(recommendPlaybackRecovery(withAlternatives(2))).toEqual([
            alternative('primary'),
            retryAfterAlternative(),
        ]);
    });

    it('offers another source, then « Réessayer », for DASH that Shaka cannot play in this browser', () => {
        const withAlternatives = (alternativeSourceCount: number) =>
            withExternalPlayers({
                diagnostic: unsupportedShakaBrowserDiagnostic(),
                sourceKind: PlaybackSourceKind.Dash,
                alternativeSourceCount,
            });

        expect(summary(withAlternatives(2))).toEqual([
            'alternative-source',
            'retry',
        ]);
        expect(
            recommendPlaybackRecovery(withAlternatives(2)).map(
                (r) => r.priority
            )
        ).toEqual(['primary', 'secondary']);
        expect(summary(withAlternatives(0))).toEqual(['retry']);
        expect(recommendPlaybackRecovery(withAlternatives(0))).toEqual([
            retry(PlaybackRecommendationReason.RetryUnknownFailure),
        ]);
        expect(recommendPlaybackRecovery(withAlternatives(2))).toEqual([
            alternative('primary'),
            retryAfterAlternative(),
        ]);
    });

    it('offers only another source for a transferable DRM error — retrying lifts no encryption', () => {
        const drmWithAlternatives = (alternativeSourceCount: number) =>
            withExternalPlayers({
                code: PlaybackDiagnosticCode.DrmOrEncryption,
                alternativeSourceCount,
            });

        expect(summary(drmWithAlternatives(2))).toEqual(['alternative-source']);
        expect(summary(drmWithAlternatives(0))).toEqual([]);
    });

    it.each(Object.values(PlaybackDiagnosticCode))(
        'never offers MPV or VLC for %s',
        (code) => {
            for (const alternativeSourceCount of [0, 2]) {
                const anyCode = withExternalPlayers({
                    code,
                    alternativeSourceCount,
                });

                expect(
                    summary(anyCode).filter((t) => t === 'mpv' || t === 'vlc')
                ).toEqual([]);
            }
        }
    );
});
