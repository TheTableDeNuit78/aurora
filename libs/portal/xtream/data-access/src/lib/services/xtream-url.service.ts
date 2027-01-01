import { inject, Injectable } from '@angular/core';
import {
    formatXtreamCatchupStart,
    normalizeXtreamServerUrl,
    StreamFormat,
    XtreamSerieEpisode,
    XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import type { ReplayTry } from '@iptvnator/portal/shared/util';
import { DatabaseService } from '@iptvnator/services';
import { XtreamCredentials } from './xtream-api.service';
import { XtreamServerMirrorsService } from './xtream-server-mirrors.service';
import { resolveXtreamVodPlaybackSource } from './xtream-vod-playback-source';

const XTREAM_CATCHUP_SCHEME = {
    LEGACY: 'legacy',
    REST: 'rest',
} as const;

type XtreamCatchupScheme =
    (typeof XTREAM_CATCHUP_SCHEME)[keyof typeof XTREAM_CATCHUP_SCHEME];

const XTREAM_CATCHUP_VARIANT = {
    LEGACY: 'legacy',
    LEGACY_M3U8: 'legacy:m3u8',
    LEGACY_TS: 'legacy:ts',
    REST_M3U8: 'rest:m3u8',
    REST_TS: 'rest:ts',
} as const;

type XtreamCatchupVariant =
    (typeof XTREAM_CATCHUP_VARIANT)[keyof typeof XTREAM_CATCHUP_VARIANT];

/** Those that give a replay in one file; the others give a playlist. */
const WHOLE_FILE_VARIANTS: readonly XtreamCatchupVariant[] = [
    XTREAM_CATCHUP_VARIANT.REST_TS,
    XTREAM_CATCHUP_VARIANT.LEGACY_TS,
    XTREAM_CATCHUP_VARIANT.LEGACY,
];

const XTREAM_CATCHUP_EXTENSIONS = {
    M3U8: 'm3u8',
    TS: 'ts',
} as const;

type XtreamCatchupExtension =
    (typeof XTREAM_CATCHUP_EXTENSIONS)[keyof typeof XTREAM_CATCHUP_EXTENSIONS];

interface NormalizedXtreamCredentials {
    password: string;
    rawPassword: string;
    rawUsername: string;
    serverUrl: string;
    username: string;
}

type XtreamProbeApi = {
    xtreamProbeUrl?: (
        url: string,
        method?: 'GET' | 'HEAD'
    ) => Promise<{ status: number }>;
};

// v5: v4 also kept forms no probe had accepted, and does not say which.
const XTREAM_CATCHUP_VARIANT_KEY_PREFIX = 'xtream-catchup-variant:v5:';

/**
 * Service for constructing Xtream stream URLs.
 * Handles URL construction for live streams, VOD, and series episodes.
 */
@Injectable({ providedIn: 'root' })
export class XtreamUrlService {
    private readonly databaseService = inject(DatabaseService);
    private readonly mirrors = inject(XtreamServerMirrorsService);
    private readonly catchupSchemeCache = new Map<
        string,
        XtreamCatchupVariant
    >();
    private readonly catchupSchemeRequests = new Map<
        string,
        Promise<XtreamCatchupVariant>
    >();

    /**
     * Construct live stream URL
     * Format: {serverUrl}/live/{username}/{password}/{streamId}.{format}
     */
    constructLiveUrl(
        credentials: XtreamCredentials,
        xtreamId: number,
        format?: string
    ): string {
        const normalizedCredentials = this.normalizeCredentials(credentials);
        if (!normalizedCredentials) {
            return '';
        }

        const streamFormat = this.resolveLiveStreamFormat(
            credentials,
            format ?? StreamFormat.AutoStreamFormat
        );
        return `${normalizedCredentials.serverUrl}/live/${normalizedCredentials.username}/${normalizedCredentials.password}/${xtreamId}.${streamFormat}`;
    }

    /** No probe: the account itself says that it gives its channels both ways. */
    constructAutoLiveTsUrl(
        credentials: XtreamCredentials,
        xtreamId: number
    ): string | undefined {
        const formats = this.getNormalizedAllowedOutputFormats(credentials);
        if (!formats?.includes('m3u8') || !formats.includes('ts'))
            return undefined;
        return (
            this.constructLiveUrl(
                credentials,
                xtreamId,
                StreamFormat.TsStreamFormat
            ) || undefined
        );
    }

    /**
     * Construct VOD stream URL
     * Format: {serverUrl}/movie/{username}/{password}/{streamId}.{extension}
     */
    constructVodUrl(
        credentials: XtreamCredentials,
        vodItem: XtreamVodDetails
    ): string {
        const source = resolveXtreamVodPlaybackSource(vodItem);
        if (!source) {
            return '';
        }
        if (source.directSource) return source.directSource;
        const normalizedCredentials = this.normalizeCredentials(credentials);
        if (!normalizedCredentials) {
            return '';
        }

        return `${normalizedCredentials.serverUrl}/movie/${normalizedCredentials.username}/${normalizedCredentials.password}/${source.streamId}.${source.containerExtension}`;
    }

    /**
     * Construct series episode stream URL
     * Format: {serverUrl}/series/{username}/{password}/{episodeId}.{extension}
     */
    constructEpisodeUrl(
        credentials: XtreamCredentials,
        episode: XtreamSerieEpisode
    ): string {
        const normalizedCredentials = this.normalizeCredentials(credentials);
        if (!normalizedCredentials) {
            return '';
        }

        return `${normalizedCredentials.serverUrl}/series/${normalizedCredentials.username}/${normalizedCredentials.password}/${episode.id}.${episode.container_extension}`;
    }

    constructCatchupUrl(
        credentials: XtreamCredentials,
        streamId: number,
        startTimestamp: number,
        stopTimestamp: number,
        scheme: XtreamCatchupScheme | XtreamCatchupVariant,
        serverTimezone?: string
    ): string {
        const normalizedCredentials = this.normalizeCredentials(credentials);
        if (!normalizedCredentials) {
            return '';
        }

        const durationMinutes = Math.max(
            1,
            Math.round((stopTimestamp - startTimestamp) / 60)
        );
        const timeString = this.formatCatchupStartTime(
            startTimestamp,
            serverTimezone
        );
        const variant = this.normalizeCatchupVariant(scheme);
        const extension = this.getCatchupVariantExtension(variant);

        if (variant.startsWith(XTREAM_CATCHUP_SCHEME.LEGACY)) {
            const params = new URLSearchParams({
                username: normalizedCredentials.rawUsername,
                password: normalizedCredentials.rawPassword,
                stream: String(streamId),
                start: timeString,
                duration: String(durationMinutes),
            });
            if (extension) {
                params.set('extension', extension);
            }
            return `${normalizedCredentials.serverUrl}/streaming/timeshift.php?${params.toString()}`;
        }

        return `${normalizedCredentials.serverUrl}/timeshift/${normalizedCredentials.username}/${normalizedCredentials.password}/${durationMinutes}/${timeString}/${streamId}.${extension ?? XTREAM_CATCHUP_EXTENSIONS.TS}`;
    }

    /**
     * An address to copy or to download: no picture tells its form, so it is
     * asked for. Never to play one: see {@link startCatchup}.
     */
    async resolveCatchupUrl(
        playlistId: string,
        credentials: XtreamCredentials,
        streamId: number,
        startTimestamp: number,
        stopTimestamp: number,
        serverTimezone?: string
    ): Promise<string> {
        const variant = await this.getCatchupVariant(
            playlistId,
            credentials,
            streamId,
            startTimestamp,
            stopTimestamp,
            serverTimezone
        );

        return this.constructCatchupUrl(
            credentials,
            streamId,
            startTimestamp,
            stopTimestamp,
            variant,
            serverTimezone
        );
    }

    /**
     * What the phone downloads a replay from: the form known already, alone,
     * else each one that gives a file. Nothing is asked here, he may still be
     * watching the channel on the account's only place: its downloader tries
     * them, once that place is free (`FilmDownloads.java`).
     */
    async catchupDownloadUrls(
        playlistId: string,
        credentials: XtreamCredentials,
        streamId: number,
        startTimestamp: number,
        stopTimestamp: number,
        serverTimezone?: string
    ): Promise<string[]> {
        const kept = await this.keptCatchupVariant(
            this.getCatchupVariantCacheKey(playlistId, credentials)
        );
        return (kept ? [kept] : WHOLE_FILE_VARIANTS).map((form) =>
            this.constructCatchupUrl(
                credentials,
                streamId,
                startTimestamp,
                stopTimestamp,
                form,
                serverTimezone
            )
        );
    }

    /**
     * A replay to play: nothing is asked here, its picture tells which form
     * is the provider's (`ReplayTries`). Known already, that one alone; else
     * each in its turn, then the first again: what the player says of a
     * programme none of them gives is the answer to the usual one.
     */
    async startCatchup(
        playlistId: string,
        credentials: XtreamCredentials,
        streamId: number,
        startTimestamp: number,
        stopTimestamp: number,
        serverTimezone?: string
    ): Promise<ReplayTry> {
        const cacheKey = this.getCatchupVariantCacheKey(
            playlistId,
            credentials
        );
        const kept = await this.keptCatchupVariant(cacheKey);
        const forms = kept
            ? [kept]
            : this.getCatchupVariantCandidates(credentials);
        const turn = (index: number): ReplayTry => {
            const form = forms[index % forms.length];
            return {
                url: this.constructCatchupUrl(
                    credentials,
                    streamId,
                    startTimestamp,
                    stopTimestamp,
                    form,
                    serverTimezone
                ),
                seen: () => {
                    if (kept) return;
                    this.catchupSchemeCache.set(cacheKey, form);
                    void this.databaseService.setAppState(cacheKey, form);
                },
                next: () =>
                    kept || index === forms.length ? null : turn(index + 1),
            };
        };
        return turn(0);
    }

    private async keptCatchupVariant(
        cacheKey: string
    ): Promise<XtreamCatchupVariant | null> {
        const cached = this.catchupSchemeCache.get(cacheKey);
        if (cached) {
            return this.normalizeCatchupVariant(cached);
        }

        const persisted = await this.databaseService.getAppState(cacheKey);
        const persistedVariant = this.parseCatchupVariant(persisted);
        if (persistedVariant) {
            this.catchupSchemeCache.set(cacheKey, persistedVariant);
        }
        return persistedVariant;
    }

    private async getCatchupVariant(
        playlistId: string,
        credentials: XtreamCredentials,
        streamId: number,
        startTimestamp: number,
        stopTimestamp: number,
        serverTimezone?: string
    ): Promise<XtreamCatchupVariant> {
        const cacheKey = this.getCatchupVariantCacheKey(
            playlistId,
            credentials
        );
        const kept = await this.keptCatchupVariant(cacheKey);
        if (kept) {
            return kept;
        }

        const inFlightRequest = this.catchupSchemeRequests.get(cacheKey);
        if (inFlightRequest) {
            return inFlightRequest;
        }

        const request = this.detectCatchupVariant(
            cacheKey,
            credentials,
            streamId,
            startTimestamp,
            stopTimestamp,
            serverTimezone
        ).finally(() => {
            this.catchupSchemeRequests.delete(cacheKey);
        });

        this.catchupSchemeRequests.set(cacheKey, request);
        return request;
    }

    private async detectCatchupVariant(
        cacheKey: string,
        credentials: XtreamCredentials,
        streamId: number,
        startTimestamp: number,
        stopTimestamp: number,
        serverTimezone?: string
    ): Promise<XtreamCatchupVariant> {
        for (const variant of this.getCatchupVariantCandidates(credentials)) {
            const url = this.constructCatchupUrl(
                credentials,
                streamId,
                startTimestamp,
                stopTimestamp,
                variant,
                serverTimezone
            );
            if (!url) {
                continue;
            }

            const status = await this.probeCatchupUrl(url);
            if (this.isAcceptedCatchupProbeStatus(status)) {
                this.catchupSchemeCache.set(cacheKey, variant);
                await this.databaseService.setAppState(cacheKey, variant);
                return variant;
            }
        }

        // None answered — the account's place taken, the server down: tried
        // once, never kept, so the next replay asks again.
        return XTREAM_CATCHUP_VARIANT.REST_TS;
    }

    private async probeCatchupUrl(url: string): Promise<number> {
        const probeUrl = (window.electron as XtreamProbeApi | undefined)
            ?.xtreamProbeUrl;

        if (typeof probeUrl !== 'function') {
            return 0;
        }

        try {
            const result = await probeUrl(url, 'GET');
            return Number(result?.status ?? 0);
        } catch {
            return 0;
        }
    }

    private isAcceptedCatchupProbeStatus(status: number): boolean {
        return status === 200 || status === 206;
    }

    private getCatchupVariantCandidates(
        credentials: XtreamCredentials
    ): XtreamCatchupVariant[] {
        const variants: XtreamCatchupVariant[] = [];

        for (const extension of this.getPreferredCatchupExtensions(
            credentials
        )) {
            variants.push(
                extension === XTREAM_CATCHUP_EXTENSIONS.M3U8
                    ? XTREAM_CATCHUP_VARIANT.REST_M3U8
                    : XTREAM_CATCHUP_VARIANT.REST_TS
            );
            variants.push(
                extension === XTREAM_CATCHUP_EXTENSIONS.M3U8
                    ? XTREAM_CATCHUP_VARIANT.LEGACY_M3U8
                    : XTREAM_CATCHUP_VARIANT.LEGACY_TS
            );
        }

        variants.push(XTREAM_CATCHUP_VARIANT.LEGACY);

        return [...new Set(variants)];
    }

    private getPreferredCatchupExtensions(
        credentials: XtreamCredentials
    ): XtreamCatchupExtension[] {
        const allowedFormats =
            this.getNormalizedAllowedOutputFormats(credentials);
        const formats =
            allowedFormats && allowedFormats.length > 0
                ? allowedFormats
                : [
                      XTREAM_CATCHUP_EXTENSIONS.M3U8,
                      XTREAM_CATCHUP_EXTENSIONS.TS,
                  ];

        const preferred = [
            XTREAM_CATCHUP_EXTENSIONS.TS,
            XTREAM_CATCHUP_EXTENSIONS.M3U8,
        ].filter((format) => formats.includes(format));

        return preferred.length > 0
            ? preferred
            : [XTREAM_CATCHUP_EXTENSIONS.TS];
    }

    private getCatchupVariantCacheKey(
        playlistId: string,
        credentials: XtreamCredentials
    ): string {
        const allowedFormats =
            this.getNormalizedAllowedOutputFormats(credentials);
        const formatSignature =
            allowedFormats && allowedFormats.length > 0
                ? [...new Set(allowedFormats)]
                      .sort()
                      .map((format) => encodeURIComponent(format))
                      .join(',')
                : 'unknown';

        return `${XTREAM_CATCHUP_VARIANT_KEY_PREFIX}${playlistId}:formats:${formatSignature}`;
    }

    private getNormalizedAllowedOutputFormats(
        credentials: XtreamCredentials
    ): string[] | undefined {
        const allowedFormats = credentials.allowedOutputFormats
            ?.map((format) => format.trim().toLowerCase())
            .filter(Boolean);

        return allowedFormats && allowedFormats.length > 0
            ? allowedFormats
            : undefined;
    }

    private normalizeCatchupVariant(
        scheme: XtreamCatchupScheme | XtreamCatchupVariant
    ): XtreamCatchupVariant {
        return (
            this.parseCatchupVariant(scheme) ?? XTREAM_CATCHUP_VARIANT.REST_TS
        );
    }

    private parseCatchupVariant(
        value: string | null
    ): XtreamCatchupVariant | null {
        const variants = Object.values(XTREAM_CATCHUP_VARIANT);
        return variants.includes(value as XtreamCatchupVariant)
            ? (value as XtreamCatchupVariant)
            : null;
    }

    private getCatchupVariantExtension(
        variant: XtreamCatchupVariant
    ): XtreamCatchupExtension | null {
        if (
            variant === XTREAM_CATCHUP_VARIANT.REST_M3U8 ||
            variant === XTREAM_CATCHUP_VARIANT.LEGACY_M3U8
        ) {
            return XTREAM_CATCHUP_EXTENSIONS.M3U8;
        }

        if (
            variant === XTREAM_CATCHUP_VARIANT.REST_TS ||
            variant === XTREAM_CATCHUP_VARIANT.LEGACY_TS
        ) {
            return XTREAM_CATCHUP_EXTENSIONS.TS;
        }

        return null;
    }

    private normalizeCredentials(
        credentials: XtreamCredentials
    ): NormalizedXtreamCredentials | null {
        const rawUsername = credentials.username.trim();
        const rawPassword = credentials.password.trim();
        if (!rawUsername || !rawPassword) {
            return null;
        }

        let serverUrl: string;
        try {
            // C96-2 B: the backup that serves the catalog serves the streams.
            serverUrl = normalizeXtreamServerUrl(
                this.mirrors.activeServer(credentials)
            );
        } catch {
            return null;
        }

        return {
            password: encodeURIComponent(rawPassword),
            rawPassword,
            rawUsername,
            serverUrl,
            username: encodeURIComponent(rawUsername),
        };
    }

    private resolveLiveStreamFormat(
        credentials: XtreamCredentials,
        requestedFormat: string
    ): string {
        const requested = requestedFormat.trim().toLowerCase();
        const allowedFormats =
            this.getNormalizedAllowedOutputFormats(credentials);

        if (!requested || requested === StreamFormat.AutoStreamFormat) {
            return this.resolveAutoLiveStreamFormat(allowedFormats);
        }

        if (allowedFormats?.length && !allowedFormats.includes(requested)) {
            return allowedFormats[0];
        }

        return requested;
    }

    private resolveAutoLiveStreamFormat(
        allowedFormats: string[] | undefined
    ): string {
        if (!allowedFormats?.length) {
            return StreamFormat.M3u8StreamFormat;
        }

        if (allowedFormats.includes(StreamFormat.M3u8StreamFormat)) {
            return StreamFormat.M3u8StreamFormat;
        }

        if (allowedFormats.includes(StreamFormat.TsStreamFormat)) {
            return StreamFormat.TsStreamFormat;
        }

        return allowedFormats[0];
    }

    /**
     * The panel reads the start segment with `strtotime()` in its own
     * timezone, so the epoch is rendered in the timezone the account info
     * reported (IANA name or clock-derived `UTC±HH:MM`,
     * `xtream-server-timezone.util.ts`). Without one, the viewer's local
     * clock is the only remaining guess.
     */
    private formatCatchupStartTime(
        timestamp: number,
        timezone?: string
    ): string {
        return formatXtreamCatchupStart(timestamp, timezone);
    }
}
