import {
    createEpisodeDownloadIdentityKey,
    indexEpisodeDownloads,
    isEpisodeDownloadEligible,
    resolveEpisodeDownload,
    type EpisodeDownloadIdentity,
    type EpisodeDownloadRecord,
} from './episode-download-identity';
import { batchFileBytes, episodeFileBytes } from './file-size-estimate';

const identity: EpisodeDownloadIdentity = {
    playlistId: 'playlist-1',
    contentType: 'episode',
    xtreamId: 301,
    seriesXtreamId: 40,
    seasonNumber: 2,
    episodeNumber: 3,
};

function row(
    overrides: Partial<EpisodeDownloadRecord> = {}
): EpisodeDownloadRecord {
    return {
        id: 1,
        playlistId: identity.playlistId,
        contentType: identity.contentType,
        xtreamId: identity.xtreamId,
        seriesXtreamId: identity.seriesXtreamId,
        seasonNumber: identity.seasonNumber,
        episodeNumber: identity.episodeNumber,
        status: 'queued',
        filePath: '/downloads/episode-3.mp4',
        ...overrides,
    };
}

/** The list read whole, and by episode (idea 141): always the same answer. */
function resolveBothWays(
    asked: EpisodeDownloadIdentity,
    rows: readonly EpisodeDownloadRecord[]
) {
    const resolution = resolveEpisodeDownload(asked, rows);
    expect(indexEpisodeDownloads(rows)(asked)).toEqual(resolution);
    return resolution;
}

describe('episode download identity', () => {
    it('does not match coordinates owned by another explicit identity scope', () => {
        const scopedIdentity = {
            ...identity,
            episodeIdentityScope: 'stalker-regular-series',
        } as EpisodeDownloadIdentity;
        const otherMode = row({
            xtreamId: 999,
            episodeIdentityScope: 'stalker-lazy-vod',
        } as Partial<EpisodeDownloadRecord>);

        expect(resolveBothWays(scopedIdentity, [otherMode])).toEqual({
            kind: 'missing',
        });
    });

    it('fails closed for unscoped coordinate ownership when the identity is scoped', () => {
        const scopedIdentity = {
            ...identity,
            episodeIdentityScope: 'stalker-regular-series',
        } as EpisodeDownloadIdentity;
        const legacyRow = row({ xtreamId: 999 });

        expect(resolveBothWays(scopedIdentity, [legacyRow])).toEqual({
            kind: 'conflict',
        });
    });

    it('fails closed for an incomplete canonical row owned by another explicit scope', () => {
        const scopedIdentity = {
            ...identity,
            episodeIdentityScope: 'stalker-regular-series',
        } as EpisodeDownloadIdentity;
        const otherMode = row({
            episodeIdentityScope: 'stalker-lazy-vod',
            seriesXtreamId: null,
        } as Partial<EpisodeDownloadRecord>);

        expect(resolveBothWays(scopedIdentity, [otherMode])).toEqual({
            kind: 'conflict',
        });
    });

    it('returns a canonical row when the same row also owns the coordinates', () => {
        const canonical = row();

        expect(resolveBothWays(identity, [canonical])).toEqual({
            kind: 'match',
            download: canonical,
        });
    });

    it.each([
        ['series id', { seriesXtreamId: null }],
        ['season number', { seasonNumber: null }],
        ['episode number', { episodeNumber: null }],
    ])(
        'treats a null legacy %s as an incomplete canonical row',
        (_label, override) => {
            const canonical = row(override);

            expect(resolveBothWays(identity, [canonical])).toEqual({
                kind: 'match',
                download: canonical,
            });
        }
    );

    it('fails closed when canonical and coordinate lookups find different rows', () => {
        const coordinateFallback = row({ xtreamId: 999 });
        const canonical = row();

        expect(
            resolveBothWays(identity, [coordinateFallback, canonical])
        ).toEqual({ kind: 'conflict' });
    });

    it('fails closed when an incomplete canonical row conflicts with a coordinate row', () => {
        const coordinateFallback = row({ id: 2, xtreamId: 999 });
        const incompleteCanonical = row({ seriesXtreamId: undefined });

        expect(
            resolveBothWays(identity, [coordinateFallback, incompleteCanonical])
        ).toEqual({ kind: 'conflict' });
    });

    it('fails closed when a canonical match has conflicting complete coordinates', () => {
        const coordinateFallback = row({ xtreamId: 999 });
        const conflictingCanonical = row({
            seriesXtreamId: 50,
            seasonNumber: 4,
            episodeNumber: 8,
        });

        expect(
            resolveBothWays(identity, [
                coordinateFallback,
                conflictingCanonical,
            ])
        ).toEqual({ kind: 'conflict' });
    });

    it('falls back to complete matching episode coordinates', () => {
        const coordinateFallback = row({ xtreamId: 999 });

        expect(resolveBothWays(identity, [coordinateFallback])).toEqual({
            kind: 'match',
            download: coordinateFallback,
        });
    });

    it('fails closed when multiple rows share the fallback coordinates', () => {
        const first = row({ id: 2, xtreamId: 999 });
        const second = row({ id: 3, xtreamId: 998 });

        const resolution = resolveBothWays(identity, [first, second]);

        expect(resolution).toEqual({ kind: 'conflict' });
        expect(isEpisodeDownloadEligible(resolution)).toBe(false);
    });

    it('does not fall back across playlists or to incomplete coordinates', () => {
        const candidates = [
            row({ playlistId: 'playlist-2' }),
            row({ xtreamId: 998, seriesXtreamId: undefined }),
            row({ xtreamId: 997, seasonNumber: undefined }),
            row({ xtreamId: 996, episodeNumber: undefined }),
            row({ contentType: 'vod', xtreamId: 995 }),
        ];

        expect(resolveBothWays(identity, candidates)).toEqual({
            kind: 'missing',
        });
    });

    it('looks for an episode among its own rows, not through the whole list', () => {
        let read = 0;
        // Defined after: a spread beside a getter is compiled to a copy of
        // its value, which counts nothing.
        const others = Array.from({ length: 500 }, (_, index) =>
            Object.defineProperty(
                row({ xtreamId: 1000 + index, episodeNumber: 10 + index }),
                'playlistId',
                {
                    get: () => {
                        read += 1;
                        return identity.playlistId;
                    },
                }
            )
        );
        const resolve = indexEpisodeDownloads([...others, row()]);
        read = 0;

        expect(resolve(identity).kind).toBe('match');
        expect(read).toBe(0);
    });

    it('allows an episode with no existing download', () => {
        expect(isEpisodeDownloadEligible(resolveBothWays(identity, []))).toBe(
            true
        );
    });

    it.each([
        ['queued', undefined, false],
        ['downloading', undefined, false],
        ['paused', undefined, false],
        ['completed', 'available', false],
        ['completed', undefined, false],
        ['completed', 'not-applicable', false],
        ['completed', 'missing', true],
        ['failed', undefined, true],
        ['canceled', undefined, true],
    ] as const)(
        'returns %s with availability %s as eligible=%s',
        (status, fileAvailability, expected) => {
            expect(
                isEpisodeDownloadEligible({
                    kind: 'match',
                    download: row({ status, fileAvailability }),
                })
            ).toBe(expected);
        }
    );

    it('creates different keys for different playlists', () => {
        expect(createEpisodeDownloadIdentityKey(identity)).not.toBe(
            createEpisodeDownloadIdentityKey({
                ...identity,
                playlistId: 'playlist-2',
            })
        );
    });

    it('creates different keys for different episode coordinates', () => {
        expect(createEpisodeDownloadIdentityKey(identity)).not.toBe(
            createEpisodeDownloadIdentityKey({
                ...identity,
                episodeNumber: identity.episodeNumber + 1,
            })
        );
    });

    it('creates different keys for different episode identity scopes', () => {
        expect(
            createEpisodeDownloadIdentityKey({
                ...identity,
                episodeIdentityScope: 'stalker-regular-series',
            })
        ).not.toBe(
            createEpisodeDownloadIdentityKey({
                ...identity,
                episodeIdentityScope: 'stalker-lazy-vod',
            })
        );
    });
});

// Ideas 133 and 141: « environ 1,4 Go » before a download starts.
describe('a file’s size before its download', () => {
    it('is its bitrate over its length, as the real file weighs', () => {
        // Hugo's provider, 23 Dec 2026: this episode's file is 0.188 GB.
        expect(
            episodeFileBytes({
                info: { bitrate: 1138, duration: '00:23:37' },
            })
        ).toBe(201_568_250);
        // The same as text, with its seconds alone.
        expect(
            episodeFileBytes({
                info: { bitrate: '1138', duration_secs: '1417' },
            })
        ).toBe(201_568_250);
    });

    it.each([
        ['no scan', undefined],
        ['an empty list for none', []],
        ['no bitrate', { duration: '00:23:37' }],
        ['a bitrate of zero', { bitrate: 0, duration: '00:23:37' }],
        ['an empty bitrate', { bitrate: ' ', duration: '00:23:37' }],
        ['a bitrate in bits', { bitrate: 1_138_000, duration: '00:23:37' }],
        ['no length', { bitrate: 1138, duration: '00:00:00' }],
        ['minutes as seconds', { bitrate: 1138, duration_secs: '42' }],
    ])('is not said with %s', (_what, info) => {
        expect(episodeFileBytes({ info })).toBeNull();
    });

    it('counts the unknown ones as the others, never from fewer than half', () => {
        expect(batchFileBytes([10, 20])).toBe(30);
        expect(batchFileBytes([10, null, 20, null])).toBe(60);
        expect(batchFileBytes([10, null, null])).toBeNull();
        expect(batchFileBytes([])).toBeNull();
    });
});
