import type {
    IXtreamDataSource,
    XtreamApiService,
    XtreamCredentials,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import type {
    XtreamSerieDetails,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { sheetEpisodes } from '@iptvnator/shared/interfaces/replaced-titles';

/** An account of this device, as its list and as its provider take it. */
export interface SourceAccount {
    playlist: NonNullable<
        Awaited<ReturnType<IXtreamDataSource['getPlaylist']>>
    >;
    credentials: XtreamCredentials;
}

/** A series of an account, and the file of each of its episodes. */
export interface SeriesCopy {
    readonly playlist: SourceAccount['playlist'];
    readonly info: Partial<XtreamSerieDetails['info']> | undefined;
    /** Null: it has none under this number, or two. */
    episodeAt(
        season: number,
        episodeNumber: number
    ): { episode: XtreamSerieEpisode; streamUrl: string } | null;
}

/** Asks the account for the series' page, never for a stream. */
export async function readSeriesCopy(
    deps: { api: XtreamApiService; urlService: XtreamUrlService },
    { playlist, credentials }: SourceAccount,
    seriesId: number
): Promise<SeriesCopy> {
    const sheet = await deps.api.getSeriesInfo(credentials, seriesId, {
        suppressErrorLog: true,
    });
    const { byNumber } = sheetEpisodes(sheet?.episodes);
    const files = new Map<number, XtreamSerieEpisode>();
    for (const season of Object.values(sheet?.episodes ?? {})) {
        if (!Array.isArray(season)) continue;
        for (const episode of season) files.set(Number(episode?.id), episode);
    }
    return {
        playlist,
        info: sheet?.info,
        episodeAt: (season, episodeNumber) => {
            const id = byNumber.get(`${season}:${episodeNumber}`);
            const episode = id ? files.get(id) : undefined;
            const streamUrl =
                episode?.container_extension &&
                deps.urlService.constructEpisodeUrl(credentials, episode);
            return episode && streamUrl ? { episode, streamUrl } : null;
        },
    };
}
