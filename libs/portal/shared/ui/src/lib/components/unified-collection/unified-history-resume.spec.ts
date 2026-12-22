import { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    getPortalPlaybackProgressPercent,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    HISTORY_REMAINING_SILENT_SECONDS,
    HISTORY_RESUME_LIMIT,
    HistoryPositionIndexes,
    historyRemainingLabel,
    historyResumeAccounts,
    historyResumeCards,
    historyRowContentId,
    historyRowPosition,
    historyRowState,
    indexHistoryPositions,
} from './unified-history-resume';

const historyRowProgress = (...args: Parameters<typeof historyRowState>) =>
    historyRowState(...args)?.percent ?? null;

function row(
    name: string,
    contentType: UnifiedCollectionItem['contentType'],
    xtreamId: number,
    viewedAt: string,
    extra: Partial<UnifiedCollectionItem> = {}
): UnifiedCollectionItem {
    const playlistId = extra.playlistId ?? 'p1';
    return {
        uid: `xtream::${playlistId}::${contentType}-${xtreamId}-${name}`,
        name,
        contentType,
        sourceType: 'xtream',
        playlistId,
        playlistName: 'Compte',
        xtreamId,
        viewedAt,
        ...extra,
    };
}

function vod(
    id: number,
    positionSeconds: number,
    durationSeconds?: number,
    extra: Partial<PlaybackPositionData> = {}
): PlaybackPositionData {
    return {
        contentXtreamId: id,
        contentType: 'vod',
        positionSeconds,
        durationSeconds,
        updatedAt: '2026-11-30T20:00:00.000Z',
        ...extra,
    };
}

function episode(
    id: number,
    series: number,
    season: number,
    number: number,
    positionSeconds: number,
    updatedAt: string
): PlaybackPositionData {
    return {
        contentXtreamId: id,
        contentType: 'episode',
        seriesXtreamId: series,
        seasonNumber: season,
        episodeNumber: number,
        positionSeconds,
        durationSeconds: 3000,
        updatedAt,
    };
}

function indexes(
    byAccount: Record<string, PlaybackPositionData[]>
): HistoryPositionIndexes {
    return new Map(
        Object.entries(byAccount).map(([id, positions]) => [
            id,
            indexHistoryPositions(positions),
        ])
    );
}

/** When a row was opened: the 10 Nov 2026 + `offset` days, at 20:00. */
function day(offset: number): string {
    return new Date(2026, 10, 10 + offset, 20, 0).toISOString();
}

const OLDER = '2026-11-29T20:00:00.000Z';
const NEWER = '2026-11-30T20:00:00.000Z';

describe('historyResumeCards', () => {
    it('keeps the four newest started titles, the newest first', () => {
        // Given out of order: the cards sort them by when they were opened.
        const rows = [3, 6, 1, 5, 2, 4].map((n) =>
            row(`Film ${n}`, 'movie', n, day(n))
        );
        const positions = [1, 2, 3, 4, 5, 6].map((n) => vod(n, 1200, 6000));

        const cards = historyResumeCards(rows, indexes({ p1: positions }));

        expect(HISTORY_RESUME_LIMIT).toBe(4);
        expect(cards.map((card) => card.item.name)).toEqual([
            'Film 6',
            'Film 5',
            'Film 4',
            'Film 3',
        ]);
    });

    it('leaves out a channel, a finished title, one barely started and one the account lost', () => {
        const rows = [
            row('TF1', 'live', 7, day(6)),
            row('Fini', 'movie', 8, day(5)),
            row('Marqué vu', 'movie', 9, day(4)),
            row('Cinq secondes', 'movie', 10, day(3)),
            row('Perdu', 'movie', 11, day(2), { catalogStatus: 'missing' }),
            row('Commencé', 'movie', 12, day(1)),
        ];
        const positions = [
            // A position under a channel's id must not make it a card.
            vod(7, 600, 3600),
            // 6 500 s of 7 200: 90 %, done.
            vod(8, 6500, 7200),
            vod(9, 100, 7200, { watched: true }),
            vod(10, 5, 7200),
            vod(11, 600, 3600),
            vod(12, 600, 3600),
        ];

        const cards = historyResumeCards(rows, indexes({ p1: positions }));

        expect(cards.map((card) => card.item.name)).toEqual(['Commencé']);
    });

    it('shows a series once, at its newest episode, with its season and episode', () => {
        const positions = [
            episode(501, 900, 1, 4, 600, OLDER),
            episode(502, 900, 1, 5, 900, NEWER),
        ];
        const dark = row('Dark', 'series', 900, day(3));

        const cards = historyResumeCards([dark], indexes({ p1: positions }));

        expect(cards).toHaveLength(1);
        expect(cards[0].position.contentXtreamId).toBe(502);
        expect(cards[0].episode).toEqual({ season: 1, episode: 5 });
        // 900 s of 3 000: 30 %, 2 100 s left.
        expect(cards[0].percent).toBe(30);
        expect(cards[0].remaining).toEqual({
            key: 'WORKSPACE.DASHBOARD.REMAINING_MINUTES',
            params: { minutes: 35 },
        });

        // Rows carrying the episodes' own ids (a direct play), and the
        // series row too: still one card, the newest episode's.
        const twice = historyResumeCards(
            [
                row('Dark', 'series', 501, day(1)),
                row('Dark', 'series', 502, day(2)),
                dark,
            ],
            indexes({ p1: positions })
        );
        expect(twice).toHaveLength(1);
        expect(twice[0].episode).toEqual({ season: 1, episode: 5 });
    });

    it('lets no older episode stand in when the newest one is done', () => {
        const positions = [
            episode(501, 900, 1, 4, 600, OLDER),
            // 2 950 s of 3 000: done.
            episode(502, 900, 1, 5, 2950, NEWER),
        ];

        const cards = historyResumeCards(
            [
                row('Dark', 'series', 900, day(3)),
                row('Dark', 'series', 501, day(1)),
            ],
            indexes({ p1: positions })
        );

        expect(cards).toEqual([]);
    });

    it('never gives a film a season and an episode', () => {
        const cards = historyResumeCards(
            [row('Alien', 'movie', 1, day(1))],
            indexes({
                p1: [vod(1, 600, 3600, { seasonNumber: 1, episodeNumber: 2 })],
            })
        );

        expect(cards[0].episode).toBeNull();
    });

    it('keeps a card under 30 s left, without « il reste »', () => {
        // 175 s of 200: 88 %, still started, 25 s left.
        const cards = historyResumeCards(
            [row('Court', 'movie', 1, day(1))],
            indexes({ p1: [vod(1, 175, 200)] })
        );

        expect(cards).toHaveLength(1);
        expect(cards[0].remaining).toBeNull();
    });

    it('keeps two accounts apart, even with the same provider id', () => {
        const mine = row('Alien', 'movie', 1, day(1));
        const theirs = row('Autre', 'movie', 1, day(2), { playlistId: 'p2' });

        const onlyMine = indexes({ p1: [vod(1, 1800, 7200)], p2: [] });
        expect(
            historyResumeCards([mine, theirs], onlyMine).map(
                (card) => card.item.name
            )
        ).toEqual(['Alien']);
        expect(historyRowProgress(theirs, onlyMine.get('p2'))).toBeNull();

        const both = indexes({
            p1: [vod(1, 1800, 7200)],
            p2: [vod(1, 3600, 7200)],
        });
        expect(
            historyResumeCards([mine, theirs], both).map((card) => [
                card.item.name,
                card.percent,
            ])
        ).toEqual([
            ['Autre', 50],
            ['Alien', 25],
        ]);
    });

    it('gives nothing without positions', () => {
        const rows = [row('Alien', 'movie', 1, day(1))];

        expect(historyResumeCards(rows, new Map())).toEqual([]);
        expect(
            historyResumeCards(
                rows,
                new Map([['p1', indexHistoryPositions(undefined)]])
            )
        ).toEqual([]);
    });
});

describe('historyRemainingLabel', () => {
    it('says what is left only above 30 s, and only with a known duration', () => {
        expect(HISTORY_REMAINING_SILENT_SECONDS).toBe(30);
        // Exactly 30 s left: silent, as the home's card is.
        expect(historyRemainingLabel(vod(1, 170, 200))).toBeNull();
        expect(historyRemainingLabel(vod(1, 169, 200))).toEqual({
            key: 'WORKSPACE.DASHBOARD.REMAINING_SECONDS',
            params: { seconds: 31 },
        });
        expect(historyRemainingLabel(vod(1, 600))).toBeNull();
        expect(historyRemainingLabel(vod(1, 600, 0))).toBeNull();
        expect(historyRemainingLabel(vod(1, 1800, 7200))).toEqual({
            key: 'WORKSPACE.DASHBOARD.REMAINING_HOURS_MINUTES',
            params: { hours: 1, minutes: 30 },
        });
    });
});

describe('historyRowProgress', () => {
    it('is the app’s own share, only while the title is started', () => {
        const positions = [
            vod(1, 1234, 5000),
            vod(2, 5, 5000),
            vod(3, 4800, 5000),
        ];
        const index = indexHistoryPositions(positions);

        expect(historyRowProgress(row('A', 'movie', 1, day(1)), index)).toBe(
            getPortalPlaybackProgressPercent(positions[0])
        );
        expect(historyRowProgress(row('A', 'movie', 1, day(1)), index)).toBe(
            25
        );
        expect(
            historyRowProgress(row('B', 'movie', 2, day(1)), index)
        ).toBeNull();
        expect(
            historyRowProgress(row('C', 'movie', 3, day(1)), index)
        ).toBeNull();
        expect(
            historyRowProgress(row('D', 'movie', 4, day(1)), index)
        ).toBeNull();
        expect(
            historyRowProgress(row('TF1', 'live', 1, day(1)), index)
        ).toBeNull();
        expect(
            historyRowProgress(row('A', 'movie', 1, day(1)), undefined)
        ).toBeNull();
    });
});

describe('historyRowPosition', () => {
    it('lets the series win when a series id and an episode id collide', () => {
        // Series 77's newest episode, and another series' episode whose own
        // id is 77 (the home's rule: parent ownership beats recency).
        const index = indexHistoryPositions([
            episode(77, 300, 2, 1, 600, NEWER),
            episode(1001, 77, 1, 3, 900, OLDER),
        ]);

        expect(
            historyRowPosition(row('Série', 'series', 77, day(1)), index)
                ?.contentXtreamId
        ).toBe(1001);
    });

    it('never takes an episode for a film with the same id', () => {
        const index = indexHistoryPositions([
            episode(5, 900, 1, 1, 600, NEWER),
        ]);

        expect(
            historyRowPosition(row('Film', 'movie', 5, day(1)), index)
        ).toBeNull();
    });
});

describe('historyResumeAccounts and historyRowContentId', () => {
    it('asks each account once, never for a channel or an M3U row', () => {
        expect(
            historyResumeAccounts([
                row('A', 'movie', 1, day(1)),
                row('B', 'series', 2, day(1)),
                row('B2', 'movie', 3, day(1)),
                row('C', 'movie', 3, day(1), { playlistId: 'p2' }),
                row('TF1', 'live', 4, day(1), { playlistId: 'p3' }),
                row('M3U', 'movie', 5, day(1), {
                    playlistId: 'p4',
                    sourceType: 'm3u',
                    xtreamId: undefined,
                }),
            ])
        ).toEqual(['p1', 'p2']);
    });

    it('reads a Stalker row by its own id', () => {
        const stalker = row('Stalker', 'movie', 0, day(1), {
            sourceType: 'stalker',
            xtreamId: undefined,
            stalkerId: '42',
        });

        expect(historyRowContentId(stalker)).toBe(42);
        expect(historyRowContentId({ ...stalker, stalkerId: '' })).toBeNull();
        expect(
            historyResumeCards([stalker], indexes({ p1: [vod(42, 600, 3600)] }))
        ).toHaveLength(1);
    });
});
