import { DOCUMENT } from '@angular/common';
import {
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import type { DashboardRailsSettings } from '@iptvnator/shared/interfaces';
import { localDay } from '@iptvnator/shared/tmdb';
import { nextEpisodeDay } from '@iptvnator/ui/components';
import {
    DashboardUpcomingService,
    type DashboardUpcomingEpisode,
    type DashboardUpcomingSeries,
} from '@iptvnator/workspace/dashboard/data-access';
import { TranslateService } from '@ngx-translate/core';
import type { DashboardRailCard } from './dashboard-rail.component';
import {
    shouldLoadTmdbRail,
    type DashboardTmdbRailsHost,
} from './dashboard-tmdb-rails';

/** What the row needs of the home page. */
export interface DashboardUpcomingHost {
    readonly rails: () => Pick<DashboardRailsSettings, 'upcomingEpisodes'>;
    readonly data: DashboardTmdbRailsHost['data'];
    readonly languageTick: () => unknown;
    /** The card this series has elsewhere on the home page. */
    readonly seriesCard: (series: DashboardUpcomingSeries) => DashboardRailCard;
}

export interface DashboardUpcoming {
    readonly cards: Signal<DashboardRailCard[]>;
    /** Its place is kept: a day known falls in the week, his series do not yet. */
    readonly expected: Signal<boolean>;
}

/**
 * Idea 77: « Cette semaine dans tes séries », the next episodes of the
 * series he watches, by day. Drawn from what was known when the home page
 * opened: the days asked meanwhile show at the next visit, so no row comes
 * in under his eyes. Aurora coming back in front of him on another day is a
 * visit too: the page left open is the same one, and would still say
 * « Aujourd'hui » of yesterday's episode. Asked after the home page's own
 * reads, as the TMDB rows (`shouldLoadTmdbRail`). Call from an injection
 * context.
 */
export function injectDashboardUpcoming(
    host: DashboardUpcomingHost
): DashboardUpcoming {
    const service = inject(DashboardUpcomingService);
    const translate = inject(TranslateService);
    const document = inject(DOCUMENT);
    /** The day of the visit, and what was known then. */
    const visitNow = () => ({
        today: localDay(new Date()),
        answers: service.answers,
    });
    const visit = signal(visitNow());
    const shown = () => host.rails().upcomingEpisodes && service.isAvailable;

    // Shown again, or in front again: a window left behind another one, or
    // a PC that slept, never hid the page.
    const onReturn = () => {
        if (visit().today !== localDay(new Date())) visit.set(visitNow());
    };
    document.addEventListener('visibilitychange', onReturn);
    document.defaultView?.addEventListener('focus', onReturn);
    inject(DestroyRef).onDestroy(() => {
        document.removeEventListener('visibilitychange', onReturn);
        document.defaultView?.removeEventListener('focus', onReturn);
    });

    effect(() => {
        if (!shouldLoadTmdbRail(host.rails().upcomingEpisodes, host)) return;
        if (!service.isAvailable) return;
        // A series watched or starred since: asked about too.
        host.data.globalRecentVodItems();
        host.data.globalFavoriteItems();
        // Each day's visit asks again.
        visit();
        untracked(() => void service.load());
    });

    return {
        cards: computed(() => {
            host.languageTick();
            const { answers, today } = visit();
            return shown()
                ? service
                      .week(answers, today)
                      .map((episode) =>
                          upcomingCard(
                              host.seriesCard(episode.series),
                              episode,
                              today,
                              translate
                          )
                      )
                : [];
        }),
        expected: computed(() => {
            const { answers, today } = visit();
            return shown() && service.isExpected(answers, today);
        }),
    };
}

/**
 * The series' own card — its poster, its name, its sheet on a click —, with
 * the episode on the poster, where « NOUVEAU » is, and its day under the
 * name. Nothing of where he is in it: that is « Reprendre »'s.
 */
function upcomingCard(
    card: DashboardRailCard,
    { season, episode, date }: DashboardUpcomingEpisode,
    today: string,
    translate: TranslateService
): DashboardRailCard {
    const locale = normalizeDateLocale(
        translate.currentLang || translate.defaultLang
    );
    const day = nextEpisodeDay(date, today, locale);
    const text: string =
        day.kind === 'on'
            ? day.date
            : translate.instant(
                  day.kind === 'today'
                      ? 'PORTALS.DETAIL.NEXT_EPISODE_TODAY'
                      : 'PORTALS.DETAIL.NEXT_EPISODE_TOMORROW'
              );
    return {
        id: `upcoming-${card.id}`,
        title: card.title,
        subtitle: text.charAt(0).toLocaleUpperCase(locale) + text.slice(1),
        catalogStatus: card.catalogStatus,
        imageUrl: card.imageUrl,
        icon: card.icon,
        contentType: card.contentType,
        titleCountries: card.titleCountries,
        categoryName: card.categoryName,
        link: card.link,
        state: card.state,
        posterBadge: translate.instant(
            'WORKSPACE.DASHBOARD.SEASON_EPISODE_BADGE',
            { season, episode }
        ),
    };
}
