import { inject, Injectable, Injector } from '@angular/core';
import {
    XTREAM_DATA_SOURCE,
    XtreamApiService,
    XtreamUrlService,
    type IXtreamDataSource,
    type XtreamCredentials,
    type XtreamRequestOptions,
} from '@iptvnator/portal/xtream/data-access';
import {
    getXtreamVodInfo,
    type ResolvedPortalPlayback,
    type VodSourceCandidate,
    type XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    applyApiMetadata,
    type ProviderVodMetadata,
} from './vod-source-metadata.util';
import {
    readSeriesCopy,
    type SeriesCopy,
    type SourceAccount,
} from './vod-source-series-copy';

/**
 * Turns a discovered source into something playable.
 *
 * This exists because discovery alone is not enough: the `content` table has
 * no `container_extension` column, and `constructVodUrl` returns '' without
 * one. Every alternative therefore costs one live `get_vod_info` against a
 * FOREIGN playlist's credentials — which is exactly why resolution is lazy and
 * never fanned out on page load.
 *
 * That same call is also the first moment real facts about a source exist, so
 * resolution doubles as the metadata upgrade from `parsed` to `api`.
 */

export interface ResolvedVodSource {
    playback: ResolvedPortalPlayback;
    /** The candidate with provider-stated facts merged in. */
    candidate: VodSourceCandidate;
}

/**
 * 5-FICHES-AUTRE-VERSION-AVANT-LE-CLIC-F4: how long one answer of an account
 * about one film serves — « check », then « Play here », ask it once.
 */
export const VOD_SOURCE_ANSWER_FRESH_MS = 60_000;

/**
 * How long a version asked ahead waits for its click. Past it, the account's
 * row is read again: he may have edited the account in between.
 */
export const VOD_SOURCE_AHEAD_FRESH_MS = 10_000;

/** What a version needs to play: its account, and what the account says. */
interface PreparedSource extends SourceAccount {
    urlService: XtreamUrlService;
    vodDetails: XtreamVodDetails;
    metadata: ProviderVodMetadata;
}

/** A film of an account. */
type SourceFilm = Pick<VodSourceCandidate, 'contentId' | 'playlistId'>;

/** What an account says of a film without playing it; null: not said. */
export interface StatedVodFacts {
    readonly height: number | null;
    readonly width: number | null;
    readonly tmdbId: number | null;
}

function sourceKey(candidate: SourceFilm): string {
    return `${candidate.playlistId}:${candidate.contentId}`;
}

/** Panels write a number as a number or as text; 0 and "" say nothing. */
function statedNumber(value: unknown): number | null {
    const said =
        typeof value === 'number' || typeof value === 'string'
            ? Number(value)
            : NaN;
    return Number.isFinite(said) && said > 0 ? said : null;
}

@Injectable({ providedIn: 'root' })
export class VodSourceResolverService {
    // Redacting: a failed `get_vod_info` carries the foreign playlist's
    // URL, and Xtream puts the username and password in that query string.
    private readonly logger = createLogger('VodSourceResolver');

    /**
     * The Xtream chain is resolved LAZILY, never at construction.
     *
     * This service is root-provided but its dependencies are route-scoped
     * (`XTREAM_DATA_SOURCE` comes from `provideXtreamDataSource()`, and
     * `XtreamApiService` pulls in `DataService`). Injecting them eagerly would
     * make merely *providing* multi-source throw outside a fully configured
     * Xtream route. Resolution only ever happens on an explicit user action —
     * play, pin, or check, or the pointer resting on that play — so deferring
     * costs nothing and cannot explode.
     */
    private readonly injector = inject(Injector);

    private getXtreamDeps(): {
        dataSource: IXtreamDataSource;
        api: XtreamApiService;
        urlService: XtreamUrlService;
    } | null {
        const dataSource = this.injector.get(XTREAM_DATA_SOURCE, null, {
            optional: true,
        });
        if (!dataSource) {
            return null;
        }

        return {
            dataSource,
            api: this.injector.get(XtreamApiService),
            urlService: this.injector.get(XtreamUrlService),
        };
    }

    /**
     * Containers are immutable per (playlist, stream) and cost a network round
     * trip to learn, so the second visit to a movie resolves instantly.
     */
    private readonly containerCache = new Map<string, string>();

    /** What the accounts said this last minute, on its way or here. */
    private readonly answers = new Map<
        string,
        { at: number; answer: Promise<XtreamVodDetails> }
    >();

    /** The version asked ahead: one, the one under the pointer. */
    private ahead: {
        key: string;
        at: number;
        prepared: Promise<PreparedSource | null>;
    } | null = null;

    /**
     * A version asked before the click that plays it. The next `resolve` of
     * that version takes what was read, on its way or here; one that failed
     * before the click is asked again by it.
     */
    askAhead(candidate: VodSourceCandidate): void {
        const key = sourceKey(candidate);
        const at = Date.now();
        if (
            this.ahead?.key === key &&
            at - this.ahead.at < VOD_SOURCE_AHEAD_FRESH_MS
        ) {
            return;
        }
        const prepared = this.prepare(candidate).catch(() => null);
        const ahead = { key, at, prepared };
        this.ahead = ahead;
        void prepared.then((found) => {
            if (!found && this.ahead === ahead) this.ahead = null;
        });
    }

    private takeAhead(
        candidate: VodSourceCandidate
    ): Promise<PreparedSource | null> | null {
        const { ahead } = this;
        if (!ahead || ahead.key !== sourceKey(candidate)) return null;
        this.ahead = null;
        return Date.now() - ahead.at < VOD_SOURCE_AHEAD_FRESH_MS
            ? ahead.prepared
            : null;
    }

    async resolve(
        candidate: VodSourceCandidate,
        options: { startTime?: number } = {}
    ): Promise<ResolvedVodSource | null> {
        const prepared = await (this.takeAhead(candidate) ??
            this.prepare(candidate));
        if (!prepared) {
            return null;
        }

        const { playlist } = prepared;
        const streamUrl = prepared.urlService.constructVodUrl(
            prepared.credentials,
            prepared.vodDetails
        );
        if (!streamUrl) {
            return null;
        }

        return {
            playback: {
                streamUrl,
                title: candidate.rawTitle,
                thumbnail: candidate.posterUrl ?? null,
                isLive: false,
                startTime: options.startTime,
                contentInfo: {
                    // The NEW source owns the position from here on — the
                    // position key is (playlistId, contentXtreamId, type).
                    playlistId: candidate.playlistId,
                    contentXtreamId: candidate.contentId,
                    contentType: 'vod',
                },
                userAgent: playlist.userAgent,
                referer: playlist.referrer,
                origin: playlist.origin,
            },
            candidate: applyApiMetadata(candidate, prepared.metadata),
        };
    }

    /**
     * The film's picture and its number, as its account states them: a
     * request for its page, never its stream, so the account's place stays
     * free. Asked behind a sheet, it fails in silence: null.
     */
    async stated(source: SourceFilm): Promise<StatedVodFacts | null> {
        const deps = this.getXtreamDeps();
        const account =
            deps &&
            (await this.loadAccount(deps.dataSource, source.playlistId));
        if (!account) {
            return null;
        }
        try {
            const details = await this.askVodInfo(
                deps.api,
                account.credentials,
                source,
                { suppressErrorLog: true }
            );
            const { height, width } = providerVodMetadataOf(details);
            return {
                height: statedNumber(height),
                width: statedNumber(width),
                tmdbId: statedNumber(getXtreamVodInfo(details)?.tmdb_id),
            };
        } catch {
            return null;
        }
    }

    /**
     * Another copy of a series, read from its own account to go on with an
     * episode. Its page is asked, never a stream; it fails in silence: null.
     */
    async series(source: SourceFilm): Promise<SeriesCopy | null> {
        const deps = this.getXtreamDeps();
        const account =
            deps &&
            (await this.loadAccount(deps.dataSource, source.playlistId));
        if (!account) {
            return null;
        }
        try {
            return await readSeriesCopy(deps, account, source.contentId);
        } catch {
            return null;
        }
    }

    private async prepare(
        candidate: VodSourceCandidate
    ): Promise<PreparedSource | null> {
        if (candidate.portalType !== 'xtream') {
            // v1 discovers Xtream only; the guard keeps a future Stalker
            // candidate from silently resolving to a broken Xtream URL.
            return null;
        }

        const deps = this.getXtreamDeps();
        if (!deps) {
            return null;
        }

        const account = await this.loadAccount(
            deps.dataSource,
            candidate.playlistId
        );
        if (!account) {
            return null;
        }

        const details = await this.loadVodDetails(
            deps.api,
            account.credentials,
            candidate
        );
        if (!details) {
            return null;
        }

        return {
            ...account,
            urlService: deps.urlService,
            ...details,
        };
    }

    /**
     * The account's answer about this film, asked once a minute at most. One
     * that failed, or that names no file, is forgotten: the next one asks.
     */
    private askVodInfo(
        api: XtreamApiService,
        credentials: XtreamCredentials,
        candidate: SourceFilm,
        options?: XtreamRequestOptions
    ): Promise<XtreamVodDetails> {
        const now = Date.now();
        for (const [key, { at }] of this.answers) {
            if (now - at >= VOD_SOURCE_ANSWER_FRESH_MS)
                this.answers.delete(key);
        }
        // An account edited meanwhile is another one.
        const key = JSON.stringify([
            sourceKey(candidate),
            credentials.serverUrl,
            credentials.username,
            credentials.password,
        ]);
        const kept = this.answers.get(key);
        if (kept) return kept.answer;

        const answer = options
            ? api.getVodInfo(credentials, candidate.contentId, options)
            : api.getVodInfo(credentials, candidate.contentId);
        const asked = { at: now, answer };
        this.answers.set(key, asked);
        const forget = () => {
            if (this.answers.get(key) === asked) this.answers.delete(key);
        };
        void answer.then((details) => {
            if (!details?.movie_data?.container_extension) forget();
        }, forget);
        return answer;
    }

    private async loadAccount(
        dataSource: IXtreamDataSource,
        playlistId: string
    ): Promise<SourceAccount | null> {
        const playlist = await this.loadPlaylist(dataSource, playlistId);
        return (
            playlist && {
                playlist,
                credentials: {
                    serverUrl: playlist.serverUrl,
                    username: playlist.username,
                    password: playlist.password,
                    userAgent: playlist.userAgent?.trim() || undefined,
                    allowedOutputFormats: playlist.allowedOutputFormats,
                },
            }
        );
    }

    private async loadPlaylist(
        dataSource: IXtreamDataSource,
        playlistId: string
    ) {
        try {
            const playlist = await dataSource.getPlaylist(playlistId);
            // A foreign playlist can be missing credentials entirely (an M3U
            // row, or a partially imported portal) — resolving would build a
            // nonsense URL.
            if (!playlist?.serverUrl || !playlist.username) {
                return null;
            }
            return playlist;
        } catch (error) {
            this.logger.warn('Loading the alternative playlist failed:', error);
            return null;
        }
    }

    private async loadVodDetails(
        api: XtreamApiService,
        credentials: XtreamCredentials,
        candidate: VodSourceCandidate
    ) {
        const cacheKey = sourceKey(candidate);
        const cachedContainer = this.containerCache.get(cacheKey);

        try {
            const vodDetails = await this.askVodInfo(
                api,
                credentials,
                candidate
            );

            const container = vodDetails?.movie_data?.container_extension;
            if (container) {
                this.containerCache.set(cacheKey, container);
            }

            return {
                vodDetails,
                metadata: providerVodMetadataOf(vodDetails),
            };
        } catch (error) {
            this.logger.warn('Reading alternative VOD details failed:', error);

            // The portal is unreachable right now, but a container learned on
            // a previous visit is still valid — enough to build a URL and let
            // playback itself report the real problem.
            if (!cachedContainer) {
                return null;
            }

            return {
                vodDetails: {
                    movie_data: {
                        stream_id: candidate.contentId,
                        container_extension: cachedContainer,
                    },
                } as Parameters<XtreamUrlService['constructVodUrl']>[1],
                metadata: { containerExtension: cachedContainer },
            };
        }
    }
}

/**
 * Xtream panels disagree about `info.video` / `info.audio`.
 *
 * The declared shape is a string array (`['H.264']`), and that is what the
 * mock server and many panels return; others return the ffprobe object with
 * `codec_name`/`width`/`height`. Reading only the object shape silently lost
 * the codec on every array-shaped response — so the source rows showed no
 * provider-stated codec and the "dub may differ" warning could never fire.
 */
/**
 * The provider's own stated facts about one movie, in the shape
 * `applyApiMetadata` consumes.
 *
 * Shared with the ROUTE's source row, which the page can build from details it
 * has already loaded. Without it the row the user is switching *from* carries
 * no facts at all, so `dubMayDiffer` has only its name to compare on the
 * commonest switch there is.
 */
export function providerVodMetadataOf(
    vodDetails:
        | { info?: unknown; movie_data?: { container_extension?: string } }
        | null
        | undefined
): ProviderVodMetadata {
    // A provider can send `info` as an array, which carries no stream data.
    const info = Array.isArray(vodDetails?.info)
        ? undefined
        : (vodDetails?.info as
              { video?: unknown; audio?: unknown } | undefined);
    const video = readStreamInfo(info?.video);
    const audio = readStreamInfo(info?.audio);

    return {
        containerExtension: vodDetails?.movie_data?.container_extension ?? null,
        videoCodec: video?.codec_name ?? null,
        audioCodec: audio?.codec_name ?? null,
        // ffprobe puts the language in `tags`; some panels hoist it.
        audioLanguage: audio?.tags?.language ?? audio?.language ?? null,
        width: video?.width ?? null,
        height: video?.height ?? null,
    };
}

/**
 * 3R-DBZ-NAL-3-OCTETS — the NAL length size of an H.264 picture as the
 * provider's scan states it (ffprobe writes `nal_length_size` as a string,
 * `"3"`), from `info.video`; undefined for another codec, the array shape,
 * or a value outside 1-4. Dragon Ball Z, episodes 1 and 8: 3.
 */
export function readVideoNalLengthSize(video: unknown): number | undefined {
    if (typeof video !== 'object' || video === null || Array.isArray(video))
        return undefined;
    const fields = video as { codec_name?: unknown; nal_length_size?: unknown };
    if (String(fields.codec_name ?? '').toLowerCase() !== 'h264')
        return undefined;
    const raw = fields.nal_length_size;
    const size =
        typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : NaN;
    return Number.isInteger(size) && size >= 1 && size <= 4 ? size : undefined;
}

export function readStreamInfo(value: unknown):
    | {
          codec_name?: string;
          width?: number;
          height?: number;
          language?: string;
          tags?: { language?: string };
      }
    | undefined {
    if (Array.isArray(value)) {
        const codec = value.find(
            (entry): entry is string =>
                typeof entry === 'string' && entry.trim() !== ''
        );
        return codec ? { codec_name: codec.trim() } : undefined;
    }

    return typeof value === 'object' && value !== null
        ? (value as { codec_name?: string; width?: number; height?: number })
        : undefined;
}
