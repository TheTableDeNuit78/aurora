import type {
    PortalAddedItem,
    PortalFavoriteItem,
    PortalRecentItem,
} from '@iptvnator/shared/interfaces';
import {
    dashboardHeroItemKey,
    HERO_ROTATION_MS,
    HERO_SLIDE_LIMIT,
    HERO_SLOT_TYPES,
    pickDashboardHeroSources,
    type DashboardHeroSourceInput,
} from './dashboard-hero-slides.utils';

const base = (
    id: number,
    type: 'live' | 'movie' | 'series',
    title: string
) => ({
    id,
    title,
    type,
    playlist_id: 'p',
    category_id: '1',
    xtream_id: id,
    source: 'xtream' as const,
});
const recent = (
    id: number,
    type: 'live' | 'movie' | 'series' = 'movie'
): PortalRecentItem => ({
    ...base(id, type, `recent-${id}`),
    viewed_at: '2026-09-01',
});
const favorite = (
    id: number,
    type: 'live' | 'movie' | 'series' = 'movie'
): PortalFavoriteItem => ({
    ...base(id, type, `favorite-${id}`),
    added_at: '2026-09-01',
});
const added = (
    id: number,
    type: 'live' | 'movie' | 'series' = 'movie'
): PortalAddedItem => ({
    ...base(id, type, `added-${id}`),
    added_at: '2026-09-01',
});

const input = (
    overrides: Partial<DashboardHeroSourceInput>
): DashboardHeroSourceInput => ({
    continueItems: [],
    favorites: [],
    recentlyAdded: [],
    mostRecent: null,
    ...overrides,
});

const summary = (sources: ReturnType<typeof pickDashboardHeroSources>) =>
    sources.map((source) => `${source.kind}:${source.item.title}`);

describe('pickDashboardHeroSources', () => {
    it("rotates through Aurora's showcase: five titles, six seconds each", () => {
        expect(HERO_SLIDE_LIMIT).toBe(5);
        expect(HERO_SLOT_TYPES).toHaveLength(HERO_SLIDE_LIMIT);
        expect(HERO_ROTATION_MS).toBe(6_000);
    });

    // Hugo, 17 Nov 2026 at 20:33: « dans la vitrine 3 films 2 series tout
    // le temps » — the old showcase's film, series, film, series, film.
    it('lays out three films and two series, film first', () => {
        expect(
            summary(
                pickDashboardHeroSources(
                    input({
                        recentlyAdded: [
                            added(1),
                            added(2),
                            added(3),
                            added(4),
                            added(5, 'series'),
                            added(6, 'series'),
                            added(7, 'series'),
                        ],
                    })
                )
            )
        ).toEqual([
            'added:added-1',
            'added:added-5',
            'added:added-2',
            'added:added-6',
            'added:added-3',
        ]);
    });

    it('lets the other kind fill the places one kind leaves', () => {
        expect(
            summary(
                pickDashboardHeroSources(
                    input({
                        recentlyAdded: [
                            added(1, 'series'),
                            added(2, 'series'),
                            added(3, 'series'),
                            added(4),
                        ],
                    })
                )
            )
        ).toEqual([
            'added:added-4',
            'added:added-1',
            'added:added-2',
            'added:added-3',
        ]);
    });

    it('takes the newest additions first, and the user titles only for the places left', () => {
        expect(
            summary(
                pickDashboardHeroSources(
                    input({
                        continueItems: [recent(1), recent(2, 'series')],
                        favorites: [favorite(10), favorite(11, 'series')],
                        recentlyAdded: [added(20), added(21)],
                    })
                )
            )
        ).toEqual([
            'added:added-20',
            'continue:recent-2',
            'added:added-21',
            'favorite:favorite-11',
            'continue:recent-1',
        ]);
    });

    // Hugo, 17 Nov 2026 at 20:22: « dans la vitrine que des films et serie
    // pas de direct ».
    it('never gives a channel a place, whichever list it comes from', () => {
        const sources = pickDashboardHeroSources(
            input({
                continueItems: [recent(1, 'live')],
                favorites: [favorite(2, 'live'), favorite(3)],
                recentlyAdded: [added(4, 'live')],
                mostRecent: recent(5, 'live'),
            })
        );

        expect(summary(sources)).toEqual(['favorite:favorite-3']);
        expect(
            pickDashboardHeroSources(input({ mostRecent: recent(5, 'live') }))
        ).toEqual([]);
    });

    it('features a title once even when it is in several lists', () => {
        const shared = recent(1);
        expect(
            summary(
                pickDashboardHeroSources(
                    input({
                        continueItems: [shared],
                        favorites: [{ ...shared, added_at: 'x' }, favorite(10)],
                        recentlyAdded: [{ ...shared, added_at: 'x' }],
                    })
                )
            )
        ).toEqual(['added:recent-1', 'favorite:favorite-10']);
    });

    it('counts a Stalker show stored as VOD as a series', () => {
        const show: PortalRecentItem = {
            ...recent(2),
            source: 'stalker',
            watch_kind: 'series',
        };
        expect(
            summary(
                pickDashboardHeroSources(
                    input({
                        continueItems: [show],
                        recentlyAdded: [added(1), added(3)],
                    })
                )
            )
        ).toEqual(['added:added-1', 'continue:recent-2', 'added:added-3']);
    });

    it('falls back to the film or series watched last only when nothing else qualifies', () => {
        const last = recent(70, 'series');
        expect(
            summary(pickDashboardHeroSources(input({ mostRecent: last })))
        ).toEqual(['recent:recent-70']);
        expect(
            summary(
                pickDashboardHeroSources(
                    input({ mostRecent: last, favorites: [favorite(10)] })
                )
            )
        ).toEqual(['favorite:favorite-10']);
        expect(pickDashboardHeroSources(input({}))).toEqual([]);
    });

    // Hugo, 17 Nov 2026 at 22:12: « il y a certaines affiches où ils sont en
    // vertical. Et du coup, ils prennent pas toute la vitrine ».
    it('leaves out a title that cannot feature, and the next of its kind takes the place', () => {
        const sources = pickDashboardHeroSources(
            input({
                continueItems: [recent(30, 'series')],
                recentlyAdded: [
                    added(1),
                    added(2),
                    added(3),
                    added(4),
                    added(5, 'series'),
                    added(6, 'series'),
                ],
                canFeature: (source) =>
                    ![2, 5].includes(source.item.id as number),
            })
        );

        expect(summary(sources)).toEqual([
            'added:added-1',
            'added:added-6',
            'added:added-3',
            'continue:recent-30',
            'added:added-4',
        ]);
    });

    it('falls back to the title watched last only when it can feature', () => {
        expect(
            pickDashboardHeroSources(
                input({
                    mostRecent: recent(70, 'series'),
                    canFeature: () => false,
                })
            )
        ).toEqual([]);
    });
});

describe('dashboardHeroItemKey', () => {
    it('identifies a title across the lists it can come from', () => {
        expect(dashboardHeroItemKey(recent(1))).toBe(
            dashboardHeroItemKey(favorite(1))
        );
        expect(dashboardHeroItemKey(recent(1))).not.toBe(
            dashboardHeroItemKey(recent(1, 'series'))
        );
    });
});
