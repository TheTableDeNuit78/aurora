import { splitSeasonSuffix } from '@iptvnator/portal/shared/util';
import {
    playlistDisplayLabel,
    resolvePortalActivityWatchKind,
    type PortalActivityItem,
} from '@iptvnator/shared/interfaces';
import type { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import type { DashboardHeroSlide } from './dashboard-hero.utils';
import {
    dashboardHeroItemKey,
    type DashboardHeroSource,
} from './dashboard-hero-slides.utils';
import { buildDashboardEpisodeBadge } from './dashboard-playback.utils';
import {
    dashboardTitleDisplay,
    dashboardTitleQualities,
} from './dashboard-title-display.util';

/*
 * A hero slide's fields read from its source alone, with no state: its id,
 * its title, its label keys, its account, its technical line, its star and
 * its "Nouveau cette semaine" mark. `DashboardHeroSlidesPresenter` builds
 * each slide with them.
 */

/** `TranslateService.instant`: a key and its parameters, translated. */
export type DashboardHeroTranslate = (
    key: string,
    params?: Record<string, unknown>
) => string;

export const DASHBOARD_HERO_TYPE_LABEL_KEYS = {
    live: 'WORKSPACE.DASHBOARD.TYPE_LIVE',
    movie: 'WORKSPACE.DASHBOARD.TYPE_MOVIE',
    series: 'WORKSPACE.DASHBOARD.TYPE_SERIES',
} as const;

const PROVIDER_LABEL_KEYS = {
    xtream: 'WORKSPACE.DASHBOARD.XTREAM',
    stalker: 'WORKSPACE.DASHBOARD.STALKER',
    m3u: 'WORKSPACE.DASHBOARD.M3U',
} as const;

/** "Nouveau cette semaine": the old showcase's 7 days (BandeauVitrine.tsx:25). */
const NEW_THIS_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** A slide's id: the place its title comes from, then the title's key. */
export function dashboardHeroSlideId(source: DashboardHeroSource): string {
    return `${source.kind}:${dashboardHeroItemKey(source.item)}`;
}

/**
 * "Большая фарма (1 сезон)" → "Большая фарма" only while the episode badge
 * names the season; without a badge the marker is the sole season identity
 * of a per-season catalog entry. A movie keeps its name as is.
 */
export function dashboardHeroSlideTitle(
    name: string,
    watchKind: PortalActivityItem['type'],
    episodeBadge: string | null
): string {
    return watchKind === 'series' && episodeBadge
        ? splitSeasonSuffix(name).title
        : name;
}

/** What a title is called on the showcase: its slide and its thumbnail. */
export function dashboardHeroNaming(
    item: PortalActivityItem,
    position: Parameters<typeof buildDashboardEpisodeBadge>[1],
    countries: Parameters<typeof dashboardTitleDisplay>[1],
    translate: DashboardHeroTranslate
) {
    // Watch kind: a Stalker embedded-VOD show routes as a movie
    const watchKind = resolvePortalActivityWatchKind(item) ?? item.type;
    const episodeBadge = buildDashboardEpisodeBadge(item, position, translate);
    // A film or a series is written as the old Aurora wrote it ("FR -
    // Trance" → "Trance" under a framed "FR"), its closing country kept
    // only where it tells two of its account's titles apart (D798).
    const display = dashboardTitleDisplay(item.title, countries);
    return {
        watchKind,
        episodeBadge,
        display,
        title: dashboardHeroSlideTitle(display.name, watchKind, episodeBadge),
    };
}

/** Whether the catalog added this title 7 days ago at most. */
export function dashboardHeroAddedThisWeek(
    source: DashboardHeroSource
): boolean {
    if (source.kind !== 'added') return false;
    const addedAt = Date.parse(source.item.added_at ?? '');
    const age = Date.now() - addedAt;
    // A clock a minute ahead of the provider's still counts as just added.
    return (
        Number.isFinite(addedAt) && age >= -60_000 && age <= NEW_THIS_WEEK_MS
    );
}

/** "1 h 52" (minutes on two digits) or "48 min", as the old showcase. */
export function dashboardHeroRuntimeLabel(
    minutes: number,
    translate: DashboardHeroTranslate
): string {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours > 0
        ? translate('WORKSPACE.DASHBOARD.HERO_RUNTIME', {
              hours,
              minutes: String(rest).padStart(2, '0'),
          })
        : translate('PORTALS.DETAIL.DURATION_MINUTES', {
              minutes: rest,
          });
}

/**
 * The old showcase's line after the language, "4K · 1 h 52": the qualities
 * the title names, then its running time; none when both are missing.
 */
export function dashboardHeroTechnicalLine(
    title: string,
    runtimeMinutes: number | null,
    translate: DashboardHeroTranslate
): string | null {
    const technical = [
        ...dashboardTitleQualities(title),
        ...(runtimeMinutes
            ? [dashboardHeroRuntimeLabel(runtimeMinutes, translate)]
            : []),
    ];
    return technical.length ? technical.join(' · ') : null;
}

/** The account a title comes from, else the name of its provider. */
export function dashboardHeroSourceLabel(
    item: Pick<PortalActivityItem, 'playlist_name' | 'source'>,
    translate: DashboardHeroTranslate
): string {
    return playlistDisplayLabel(
        item.playlist_name,
        translate(
            item.source
                ? PROVIDER_LABEL_KEYS[item.source]
                : 'WORKSPACE.DASHBOARD.PROVIDER'
        )
    );
}

/**
 * The showcase's star, on Xtream titles only and never on a title to
 * resume: lit when the title is a favorite.
 */
export function dashboardHeroFavorite(
    data: Pick<DashboardDataService, 'isXtreamFavorite'>,
    source: DashboardHeroSource
): DashboardHeroSlide['favorite'] {
    const canStar =
        source.item.source === 'xtream' && source.kind !== 'continue';
    return canStar
        ? {
              active:
                  source.kind === 'favorite' ||
                  data.isXtreamFavorite(source.item),
          }
        : null;
}

/** The showcase's reason line: why this title is featured. */
export function dashboardHeroReasonLabelKey(
    source: DashboardHeroSource
): string {
    switch (source.kind) {
        case 'continue':
            return 'WORKSPACE.DASHBOARD.CONTINUE_WATCHING';
        case 'favorite':
            return 'WORKSPACE.DASHBOARD.HERO_FAVORITE';
        case 'added':
            return 'WORKSPACE.DASHBOARD.HERO_RECENTLY_ADDED';
        case 'recent':
            return 'WORKSPACE.DASHBOARD.RECENTLY_WATCHED';
    }
}
