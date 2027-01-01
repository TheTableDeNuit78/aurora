import type { Injector } from '@angular/core';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    checkNewEpisodes,
    NewEpisodesService,
    type FollowedSeries,
    type NewEpisodesSource,
} from '@iptvnator/portal/shared/data-access';
import { buildXtreamNavigationTarget } from '@iptvnator/portal/shared/util';
import {
    type IXtreamDataSource,
    XTREAM_DATA_SOURCE,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { LazySnackBar } from '@iptvnator/services';
import {
    titleDisplay,
    type PlaylistMeta,
    type WaitedArrivalNotice,
    type XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';
import {
    openArrivalToast,
    type ArrivalToastDeps,
} from './xtream-waited-arrivals';

/** The texts of « Nouvel épisode » (idea 76). */
export const NEW_EPISODES_KEYS = 'WORKSPACE.NEW_EPISODES';
/** Several series: the first three names, then « … », as the arrivals'. */
const NAMES_SHOWN = 3;

type Account = Pick<
    PlaylistMeta,
    '_id' | 'serverUrl' | 'username' | 'password' | 'userAgent'
>;
type Catalog = Pick<
    IXtreamDataSource,
    'getAllPlaybackPositions' | 'getContentByXtreamId'
>;

/** The account's catalog and its provider, as the check asks them. */
export function newEpisodesSource(
    account: Account,
    catalog: Catalog,
    api: Pick<XtreamApiService, 'getSeriesInfo'>
): NewEpisodesSource | null {
    const { serverUrl, username, password } = account;
    if (!serverUrl || !username || !password) return null;
    const userAgent = account.userAgent?.trim() || undefined;
    return {
        positions: () => catalog.getAllPlaybackPositions(account._id),
        listed: (seriesId) =>
            catalog.getContentByXtreamId(seriesId, account._id, 'series'),
        episodes: async (seriesId) =>
            (
                await api.getSeriesInfo(
                    { serverUrl, username, password, userAgent },
                    seriesId,
                    { suppressErrorLog: true }
                )
            )?.episodes ?? {},
    };
}

/**
 * The series he started, after their account's catalog was updated; nothing
 * when its series list was not. Never throws: the update goes on.
 */
export async function checkEpisodesAfterUpdate(
    followed: NewEpisodesService,
    catalog: Catalog | null,
    api: Pick<XtreamApiService, 'getSeriesInfo'>,
    account: Account,
    outcome: XtreamCatalogUpdateOutcome
): Promise<void> {
    const listed = outcome.types.some(
        (type) => type.type === 'series' && type.downloaded && type.applied
    );
    const source =
        listed && catalog ? newEpisodesSource(account, catalog, api) : null;
    if (!source) return;
    await checkNewEpisodes(followed, account._id, source).catch(
        () => undefined
    );
}

type Say = ArrivalToastDeps['translate'];

/** The series as the Home page writes them, the first three. */
function names(series: readonly FollowedSeries[]): string {
    const shown = series
        .slice(0, NAMES_SHOWN)
        .map((row) => nameOf(row))
        .join(', ');
    return series.length > NAMES_SHOWN ? `${shown}…` : shown;
}

const nameOf = (row: FollowedSeries): string =>
    titleDisplay(row.arrived?.title ?? '').name;

/** The toast's line, and Windows' title and body. */
export function newEpisodesText(
    translate: Say,
    series: readonly FollowedSeries[]
): { text: string; notice: WaitedArrivalNotice } {
    const say = (key: string, params: Record<string, string | number>) =>
        String(translate.instant(`${NEW_EPISODES_KEYS}.${key}`, params));
    const arrived = series[0].arrived;
    if (series.length > 1 || !arrived) {
        const params = { count: series.length, names: names(series) };
        return {
            text: say('SERIES', params),
            notice: {
                title: say('NOTICE_SERIES_TITLE', params),
                body: say('NOTICE_SERIES_BODY', params),
            },
        };
    }
    const params = {
        title: nameOf(series[0]),
        season: arrived.season,
        number: arrived.number,
        count: arrived.count,
    };
    const many = arrived.count > 1 ? 'MANY' : 'ONE';
    return {
        text: say(many, params),
        notice: {
            title: say(`NOTICE_${many}_TITLE`, params),
            body: say('NOTICE_BODY', params),
        },
    };
}

/** Android's, at night (6.2): as `nightArrivalNotice`. */
export function nightEpisodesNotice(
    translate: Say,
    series: readonly FollowedSeries[]
): WaitedArrivalNotice {
    const { title } = newEpisodesText(translate, series).notice;
    const { arrived } = series[0];
    const body =
        series.length > 1 || !arrived
            ? names(series)
            : String(
                  translate.instant(`${NEW_EPISODES_KEYS}.NIGHT_BODY`, {
                      season: arrived.season,
                      number: arrived.number,
                  })
              );
    return { title, body };
}

export interface NewEpisodesDeps extends ArrivalToastDeps {
    readonly router: Pick<Router, 'navigate' | 'navigateByUrl'>;
    readonly followed: Pick<NewEpisodesService, 'unsaid' | 'markSaid'>;
    readonly catalog: Pick<Catalog, 'getContentByXtreamId'> | null;
}

/**
 * « Voir »: the series' own sheet, which opens on the first episode he has
 * not seen; several series, the Home page, where each card says it.
 */
async function view(
    deps: NewEpisodesDeps,
    series: readonly FollowedSeries[]
): Promise<void> {
    const [{ playlistId, seriesId }] = series;
    const item =
        series.length === 1
            ? await deps.catalog
                  ?.getContentByXtreamId(seriesId, playlistId, 'series')
                  .catch(() => null)
            : null;
    if (!item) {
        await deps.router.navigateByUrl('/workspace/dashboard');
        return;
    }
    const { link, state } = buildXtreamNavigationTarget({
        playlistId,
        type: 'series',
        categoryId: item.category_id,
        itemId: seriesId,
        title: item.title,
        imageUrl: item.poster_url,
    });
    await deps.router.navigate(link, { state });
}

/** Said once: the card keeps the news. Resolves once the toast is gone. */
export async function openNewEpisodesToast(
    deps: NewEpisodesDeps,
    series: readonly FollowedSeries[]
): Promise<void> {
    if (series.length === 0) return;
    await openArrivalToast(deps, {
        ...newEpisodesText(deps.translate, series),
        shown: () => deps.followed.markSaid(series),
        view: () => void view(deps, series).catch(() => undefined),
    });
}

/**
 * The daily update's turn (`runXtreamDailyUpdate`): after its « liste
 * raccourcie » and what he waited for (`toasts`, which its own joins), before
 * the new titles' one, never over a film (`quiet`). What is left to say is
 * read once its turn comes: another update during a long film changes it.
 */
export function queueNewEpisodes(
    deps: NewEpisodesDeps,
    toasts: Promise<void>[],
    quiet?: () => Promise<void>
): void {
    if (deps.followed.unsaid().length === 0) return;
    const before = Promise.all(toasts);
    toasts.push(
        before
            .then(() => quiet?.())
            .then(() => openNewEpisodesToast(deps, deps.followed.unsaid()))
    );
}

/** « Préparer » updated an account by hand: as the daily update, at once. */
export async function sayEpisodesAfterPrepare(
    injector: Injector,
    playlistId: string,
    outcome: XtreamCatalogUpdateOutcome,
    shown: Promise<unknown>
): Promise<void> {
    const followed = injector.get(NewEpisodesService);
    const catalog = injector.get(XTREAM_DATA_SOURCE, null);
    const account = (
        await firstValueFrom(injector.get(Store).select(selectAllPlaylistsMeta))
    ).find((playlist) => playlist._id === playlistId);
    if (!account) return;
    await checkEpisodesAfterUpdate(
        followed,
        catalog,
        injector.get(XtreamApiService),
        account,
        outcome
    );
    await shown;
    await openNewEpisodesToast(
        {
            snackBar: injector.get(LazySnackBar),
            translate: injector.get(TranslateService),
            router: injector.get(Router),
            followed,
            catalog,
        },
        followed.unsaid()
    );
}
