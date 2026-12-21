import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { portalSeriesBadge } from './portal-series-badge';

const episode = (
    overrides: Partial<PlaybackPositionData>
): PlaybackPositionData => ({
    contentXtreamId: 1,
    contentType: 'episode',
    seriesXtreamId: 9,
    positionSeconds: 600,
    durationSeconds: 2400,
    ...overrides,
});

// The old Series card's badge (`badgeDeLaSerie`, D33, series.md): read from
// the episode played last, never an invented « next » number.
describe('portalSeriesBadge', () => {
    it('is nothing for a series never played', () => {
        expect(portalSeriesBadge(undefined)).toBeNull();
        expect(portalSeriesBadge([])).toBeNull();
    });

    it('names the episode under way, its season and number padded', () => {
        expect(
            portalSeriesBadge([episode({ seasonNumber: 2, episodeNumber: 6 })])
        ).toEqual({ kind: 'episode', code: 'S02E06' });
        expect(
            portalSeriesBadge([
                episode({ seasonNumber: 12, episodeNumber: 104 }),
            ])
        ).toEqual({ kind: 'episode', code: 'S12E104' });
    });

    it('says « À SUIVRE » once that episode is finished, keeping how far for the hint', () => {
        expect(
            portalSeriesBadge([
                episode({
                    seasonNumber: 1,
                    episodeNumber: 10,
                    positionSeconds: 2300,
                }),
            ])
        ).toEqual({ kind: 'next', code: 'S01E10' });
        // Marked watched by hand, its position untouched.
        expect(
            portalSeriesBadge([
                episode({
                    seasonNumber: 1,
                    episodeNumber: 3,
                    positionSeconds: 0,
                    watched: true,
                }),
            ])
        ).toEqual({ kind: 'next', code: 'S01E03' });
    });

    it('reads the episode played last, whatever the order', () => {
        const rows = [
            episode({
                seasonNumber: 1,
                episodeNumber: 2,
                updatedAt: '2026-11-10T20:00:00.000Z',
            }),
            episode({
                seasonNumber: 1,
                episodeNumber: 4,
                positionSeconds: 2400,
                updatedAt: '2026-11-12T20:00:00.000Z',
            }),
            episode({
                seasonNumber: 1,
                episodeNumber: 3,
                updatedAt: '2026-11-11T20:00:00.000Z',
            }),
        ];
        expect(portalSeriesBadge(rows)).toEqual({
            kind: 'next',
            code: 'S01E04',
        });
        expect(portalSeriesBadge([...rows].reverse())).toEqual({
            kind: 'next',
            code: 'S01E04',
        });
    });

    it('reads a season marked watched at once as far as its last episode', () => {
        // One transaction, one second (`CURRENT_TIMESTAMP`, as the database
        // writes it): the furthest episode, whatever the rows' order.
        const at = '2026-11-18 09:34:00';
        const rows = [2, 1].flatMap((seasonNumber) =>
            [1, 8, 3].map((episodeNumber) =>
                episode({
                    seasonNumber,
                    episodeNumber,
                    watched: true,
                    updatedAt: at,
                })
            )
        );
        expect(portalSeriesBadge(rows)).toEqual({
            kind: 'next',
            code: 'S02E08',
        });
        expect(portalSeriesBadge([...rows].reverse())).toEqual({
            kind: 'next',
            code: 'S02E08',
        });
        // Undated rows too; a row with no number never wins the tie.
        expect(
            portalSeriesBadge([
                episode({ seasonNumber: 1, episodeNumber: 7 }),
                episode({}),
                episode({ seasonNumber: 1, episodeNumber: 2 }),
            ])
        ).toEqual({ kind: 'episode', code: 'S01E07' });
    });

    it('prefers a dated row to an undated one', () => {
        expect(
            portalSeriesBadge([
                episode({ seasonNumber: 1, episodeNumber: 1 }),
                episode({
                    seasonNumber: 1,
                    episodeNumber: 5,
                    updatedAt: '2026-11-12T20:00:00.000Z',
                }),
            ])
        ).toEqual({ kind: 'episode', code: 'S01E05' });
    });

    it('says « EN COURS » or « À SUIVRE » without a number the provider never gave', () => {
        expect(portalSeriesBadge([episode({})])).toEqual({
            kind: 'started',
            code: null,
        });
        expect(
            portalSeriesBadge([
                episode({ seasonNumber: 1, positionSeconds: 2400 }),
            ])
        ).toEqual({ kind: 'next', code: null });
        // A number without its season, or a broken one, writes no code.
        expect(portalSeriesBadge([episode({ episodeNumber: 4 })])).toEqual({
            kind: 'started',
            code: null,
        });
        for (const seasonNumber of [-1, 1.5]) {
            expect(
                portalSeriesBadge([episode({ seasonNumber, episodeNumber: 4 })])
            ).toEqual({ kind: 'started', code: null });
        }
    });
});
