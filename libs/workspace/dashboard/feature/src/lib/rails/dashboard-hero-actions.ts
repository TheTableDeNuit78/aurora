import {
    withDownloadOnArrival,
    withPlayOnArrival,
} from '@iptvnator/portal/shared/util';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import type { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import type {
    DashboardHeroAction,
    DashboardHeroSlide,
} from './dashboard-hero.utils';
import type { DashboardHeroSource } from './dashboard-hero-slides.utils';
import { dashboardRemainingLabel } from './dashboard-playback.utils';

/** The links and navigation states the showcase's buttons open. */
export type DashboardHeroActionData = Pick<
    DashboardDataService,
    | 'getGlobalFavoriteLink'
    | 'getGlobalFavoriteNavigationState'
    | 'getRecentlyAddedLink'
    | 'getRecentlyAddedNavigationState'
    | 'getRecentItemLink'
    | 'getRecentItemNavigationState'
    | 'getRecentItemDetailNavigationState'
    | 'getRecentItemResumeNavigation'
>;

/**
 * Resume slides keep the hero's resume handoff (a saved series episode
 * auto-plays) and offer "Details" as the detail-only way in; discovery
 * and fallback slides open the detail page. The title of every film or
 * series opens that page too, with the state that never plays.
 */
export function dashboardHeroActionsFor(
    data: DashboardHeroActionData,
    source: DashboardHeroSource,
    position: PlaybackPositionData | null,
    watchKind: 'live' | 'movie' | 'series'
): Pick<
    DashboardHeroSlide,
    'primaryAction' | 'secondaryAction' | 'detailLink'
> {
    // The old showcase's buttons (Hugo's choice C51 A): a film plays, a
    // series opens on its episodes. A detail page that cannot play on
    // arrival (Stalker, M3U) keeps "Details": the button never promises
    // what it does not do.
    const titleAction = (
        link: string[],
        state: Record<string, unknown> | undefined
    ): DashboardHeroAction =>
        watchKind === 'series'
            ? episodesAction(link, state)
            : source.item.source === 'xtream'
              ? playTitleAction(link, state)
              : detailsAction(link, state);
    // No channel is featured any more (Hugo, 17 Nov 2026 at 20:22: « dans
    // la vitrine que des films et serie pas de direct »).
    switch (source.kind) {
        case 'favorite': {
            const link = data.getGlobalFavoriteLink(source.item);
            const state = data.getGlobalFavoriteNavigationState(source.item);
            return {
                primaryAction: titleAction(link, state),
                secondaryAction: null,
                detailLink: { link, state },
            };
        }
        case 'added': {
            const link = data.getRecentlyAddedLink(source.item);
            const state = data.getRecentlyAddedNavigationState(source.item);
            return {
                primaryAction: titleAction(link, state),
                secondaryAction: null,
                detailLink: { link, state },
            };
        }
        case 'continue':
        case 'recent': {
            const item = source.item;
            const link = data.getRecentItemLink(item);
            const state = data.getRecentItemNavigationState(item);
            if (item.type === 'live') {
                return {
                    primaryAction: watchLiveAction(link, state),
                    secondaryAction: null,
                    detailLink: null,
                };
            }
            const detailState = data.getRecentItemDetailNavigationState(item);
            const detailLink = { link, state: detailState };
            // The fallback row can be a finished title (the resume
            // candidates skip those): nothing to continue, open details.
            if (source.kind === 'recent') {
                return {
                    primaryAction: titleAction(link, detailState),
                    secondaryAction: null,
                    detailLink,
                };
            }
            const canResume = data.getRecentItemResumeNavigation(item) !== null;
            return {
                primaryAction: {
                    labelKey: 'WORKSPACE.DASHBOARD.HERO_CONTINUE',
                    icon: 'play_arrow',
                    link,
                    state,
                    remainingLabel: dashboardRemainingLabel(position),
                    testId: 'dashboard-hero-primary-action',
                },
                secondaryAction: canResume
                    ? {
                          ...detailsAction(link, detailState),
                          testId: 'dashboard-hero-secondary-action',
                      }
                    : null,
                detailLink,
            };
        }
    }
}

/** « Lire » and « Reprendre »: the click starts the title. */
export function playsTitle({ labelKey }: DashboardHeroAction): boolean {
    return (
        labelKey === 'WORKSPACE.DASHBOARD.HERO_PLAY_TITLE' ||
        labelKey === 'WORKSPACE.DASHBOARD.HERO_CONTINUE'
    );
}

/**
 * The old Films showcase's third round (`.heroRond`, « Télécharger ce
 * film »): a film just added to an Xtream account; its detail page starts
 * its own download on arrival. Null for anything else.
 */
export function dashboardHeroDownloadFor(
    data: Pick<
        DashboardHeroActionData,
        'getRecentlyAddedLink' | 'getRecentlyAddedNavigationState'
    >,
    source: DashboardHeroSource
): DashboardHeroAction | null {
    if (source.kind !== 'added') {
        return null;
    }
    // Taken after the kind is known: only then is it an added title.
    const item = source.item;
    if (item.type !== 'movie' || item.source !== 'xtream') {
        return null;
    }
    return {
        labelKey: 'WORKSPACE.DASHBOARD.HERO_DOWNLOAD',
        icon: 'download',
        link: data.getRecentlyAddedLink(item),
        state: withDownloadOnArrival(
            data.getRecentlyAddedNavigationState(item)
        ),
        testId: 'dashboard-hero-download',
    };
}

function watchLiveAction(
    link: string[],
    state: Record<string, unknown> | undefined
): DashboardHeroAction {
    return {
        labelKey: 'WORKSPACE.DASHBOARD.HERO_WATCH_LIVE',
        icon: 'play_arrow',
        link,
        state,
        testId: 'dashboard-hero-primary-action',
    };
}

/** "▶ Lire": the film's detail page plays it as soon as it has loaded. */
function playTitleAction(
    link: string[],
    state: Record<string, unknown> | undefined
): DashboardHeroAction {
    return {
        labelKey: 'WORKSPACE.DASHBOARD.HERO_PLAY_TITLE',
        icon: 'play_arrow',
        link,
        state: withPlayOnArrival(state),
        testId: 'dashboard-hero-primary-action',
    };
}

/** "Voir les épisodes": a series opens on its detail page, to choose. */
function episodesAction(
    link: string[],
    state: Record<string, unknown> | undefined
): DashboardHeroAction {
    return {
        labelKey: 'WORKSPACE.DASHBOARD.HERO_EPISODES',
        icon: 'video_library',
        link,
        state,
        testId: 'dashboard-hero-primary-action',
    };
}

function detailsAction(
    link: string[],
    state: Record<string, unknown> | undefined
): DashboardHeroAction {
    return {
        labelKey: 'WORKSPACE.DASHBOARD.HERO_DETAILS',
        icon: 'info',
        link,
        state,
        testId: 'dashboard-hero-primary-action',
    };
}
