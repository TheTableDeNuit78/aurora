import type { EpgResponse } from '../xtream-epg-normalizer';
import { inject, Injectable } from '@angular/core';
import { EpgPreferencesService, DataService } from '@iptvnator/services';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    EpgItem,
    XtreamCategory,
    XtreamCodeActions,
    XtreamLiveStream,
    XtreamSerieDetails,
    XtreamSerieItem,
    XtreamVodDetails,
    XtreamVodStream,
    XTREAM_REQUEST,
    normalizeXtreamServerUrl,
    windowEpgItemsAtProviderClock,
} from '@iptvnator/shared/interfaces';
import { XtreamAccountInfo } from '../account-info/account-info.interface';
import { quietFailureSayer } from './xtream-quiet-failure';
import { XtreamServerMirrorsService } from './xtream-server-mirrors.service';

/**
 * Xtream API credentials
 */
export interface XtreamCredentials {
    userAgent?: string;
    allowedOutputFormats?: string[];
    serverUrl: string;
    username: string;
    password: string;
    /**
     * The panel's timezone as persisted from its account info
     * (`resolveXtreamServerTimezone`); lets EPG `start`/`end` strings that
     * arrive without `start_timestamp` be read in the clock the panel wrote
     * them in instead of the viewer's.
     */
    serverTimezone?: string;
}

/**
 * Category type mapping for API calls
 */
export type CategoryType = 'live' | 'vod' | 'series';

/**
 * Stream type mapping for API calls
 */
export type StreamType = 'live' | 'movie' | 'series';

export interface XtreamRequestOptions {
    signal?: AbortSignal;
    requestId?: string;
    sessionId?: string;
    suppressErrorLog?: boolean;
}

export interface XtreamVodCatalogRequestOptions extends XtreamRequestOptions {
    categoryId?: string | number;
}

const XTREAM_ACCOUNT_ACTIONS = [
    XtreamCodeActions.GetAccountInfo,
    null,
    'get_profile',
] as const;

/** Service for all Xtream Codes API interactions. */
@Injectable({ providedIn: 'root' })
export class XtreamApiService {
    private readonly dataService = inject(DataService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly mirrors = inject(XtreamServerMirrorsService);
    private readonly logger = createLogger('XtreamApiService');

    /** Says a quiet request's failure now that a sheet waited for it. */
    readonly sayFailure = quietFailureSayer(this.dataService, this.logger);

    async cancelSession(sessionId: string): Promise<boolean> {
        if (
            !sessionId ||
            typeof window.electron?.xtreamCancelSession !== 'function'
        ) {
            return false;
        }

        try {
            const result = await window.electron.xtreamCancelSession(sessionId);
            return result.success;
        } catch (error) {
            this.logger.error('Failed to cancel Xtream session:', error);
            return false;
        }
    }

    /**
     * Get account/portal status
     */
    async getAccountInfo(
        credentials: XtreamCredentials,
        options?: XtreamRequestOptions
    ): Promise<XtreamAccountInfo> {
        let lastError: unknown;
        let lastResponse: XtreamAccountInfo | null = null;

        for (const action of XTREAM_ACCOUNT_ACTIONS) {
            try {
                const response = await this.sendRequest<XtreamAccountInfo>(
                    credentials,
                    action ? { action } : {},
                    options
                );

                if (this.hasAccountInfoPayload(response)) {
                    return response;
                }

                lastResponse = response;
            } catch (error) {
                lastError = error;
            }
        }

        if (lastResponse) {
            return lastResponse;
        }

        throw lastError instanceof Error
            ? lastError
            : new Error('Failed to fetch Xtream account info');
    }

    /**
     * Get categories by type
     */
    async getCategories(
        credentials: XtreamCredentials,
        type: CategoryType,
        options?: XtreamRequestOptions
    ): Promise<XtreamCategory[]> {
        const actionMap: Record<CategoryType, XtreamCodeActions> = {
            live: XtreamCodeActions.GetLiveCategories,
            vod: XtreamCodeActions.GetVodCategories,
            series: XtreamCodeActions.GetSeriesCategories,
        };

        const response = await this.sendRequest(
            credentials,
            { action: actionMap[type] },
            options
        );

        if (!Array.isArray(response)) {
            throw new Error('The source did not return a valid catalog.');
        }
        return response;
    }

    /**
     * Get live streams
     */
    async getLiveStreams(
        credentials: XtreamCredentials,
        options?: XtreamRequestOptions
    ): Promise<XtreamLiveStream[]> {
        const response = await this.sendRequest(
            credentials,
            { action: XtreamCodeActions.GetLiveStreams },
            options
        );

        if (!Array.isArray(response)) {
            throw new Error('The source did not return a valid catalog.');
        }
        return response;
    }

    /**
     * Get VOD streams
     */
    async getVodStreams(
        credentials: XtreamCredentials,
        options?: XtreamVodCatalogRequestOptions
    ): Promise<XtreamVodStream[]> {
        const response = await this.sendRequest(
            credentials,
            {
                action: XtreamCodeActions.GetVodStreams,
                ...(options?.categoryId !== undefined
                    ? { category_id: options.categoryId }
                    : {}),
            },
            options
        );

        if (!Array.isArray(response)) {
            throw new Error('The source did not return a valid catalog.');
        }
        return response;
    }

    async getVodStream(
        credentials: XtreamCredentials,
        vodId: string | number,
        categoryId: string | number,
        options?: XtreamRequestOptions
    ): Promise<XtreamVodStream | null> {
        const streams = await this.getVodStreams(credentials, {
            ...options,
            categoryId,
        });

        return (
            streams.find(
                (stream) => Number(stream.stream_id) === Number(vodId)
            ) ?? null
        );
    }

    /**
     * Get series items
     */
    async getSeriesStreams(
        credentials: XtreamCredentials,
        options?: XtreamRequestOptions
    ): Promise<XtreamSerieItem[]> {
        const response = await this.sendRequest(
            credentials,
            { action: XtreamCodeActions.GetSeries },
            options
        );

        if (!Array.isArray(response)) {
            throw new Error('The source did not return a valid catalog.');
        }
        return response;
    }

    /**
     * Get streams by type (unified method)
     */
    async getStreams(
        credentials: XtreamCredentials,
        type: StreamType,
        options?: XtreamRequestOptions
    ): Promise<XtreamLiveStream[] | XtreamVodStream[] | XtreamSerieItem[]> {
        switch (type) {
            case 'live':
                return this.getLiveStreams(credentials, options);
            case 'movie':
                return this.getVodStreams(credentials, options);
            case 'series':
                return this.getSeriesStreams(credentials, options);
        }
    }

    /**
     * Get VOD details
     */
    async getVodInfo(
        credentials: XtreamCredentials,
        vodId: string | number,
        options?: XtreamRequestOptions
    ): Promise<XtreamVodDetails> {
        return this.sendRequest(
            credentials,
            {
                action: XtreamCodeActions.GetVodInfo,
                vod_id: vodId,
            },
            options
        );
    }

    /**
     * Get series details
     */
    async getSeriesInfo(
        credentials: XtreamCredentials,
        seriesId: string | number,
        options?: XtreamRequestOptions
    ): Promise<XtreamSerieDetails> {
        return this.sendRequest(
            credentials,
            {
                action: XtreamCodeActions.GetSeriesInfo,
                series_id: seriesId,
            },
            options
        );
    }

    /**
     * Get short EPG for a stream
     * Returns decoded EPG items (title and description are base64 decoded)
     *
     * Some panels keep serving a short EPG cut hours ago: every programme in
     * it is over, and asking again returns the same one (12 guides out of 76,
     * measured on 20 Dec 2026), while their full schedule is right. Such an
     * answer is replaced by the same window of the full schedule.
     */
    async getShortEpg(
        credentials: XtreamCredentials,
        streamId: number,
        limit = 10,
        options?: XtreamRequestOptions
    ): Promise<EpgItem[]> {
        const epg = await this.sendEpgRequest(credentials, options, {
            action: XtreamCodeActions.GetShortEpg,
            stream_id: streamId,
            limit,
        });

        const items = epg.normalizer.normalizeShortEpgItems(
            epg.response,
            credentials.serverTimezone
        );
        if (
            !items.length ||
            windowEpgItemsAtProviderClock(items, 0, 1).length
        ) {
            return items;
        }

        const schedule = await this.getFullEpg(
            credentials,
            streamId,
            options
        ).catch(() => {
            options?.signal?.throwIfAborted();
            return [];
        });
        const current = windowEpgItemsAtProviderClock(schedule, 0, limit);
        return current.length ? current : items;
    }

    /**
     * Get the full EPG schedule for a stream.
     * Uses the documented endpoint with a fallback for older typoed panels.
     */
    async getFullEpg(
        credentials: XtreamCredentials,
        streamId: number,
        options?: XtreamRequestOptions
    ): Promise<EpgItem[]> {
        // The answers that came back but were no schedule (C65 A (5), below).
        const unreadable = new Set<unknown>();
        const fetchSchedule = async (action: XtreamCodeActions) => {
            const epg = await this.sendEpgRequest(credentials, options, {
                action,
                stream_id: streamId,
            });
            try {
                return epg.normalizer.normalizeFullEpgItems(
                    epg.response,
                    credentials.serverTimezone
                );
            } catch (error) {
                unreadable.add(error);
                throw error;
            }
        };
        const unsupported = (status?: number) =>
            status === 404 || status === 405 || status === 501;
        let primaryError: { status?: number } | null | undefined;
        const primary = await fetchSchedule(
            XtreamCodeActions.GetSimpleDataTable
        ).catch((error: { status?: number } | null) => {
            primaryError = error;
        });
        if (primary?.length) return primary;
        const legacy = await fetchSchedule(
            XtreamCodeActions.GetSimpleDateTable
        ).catch((error: { status?: number } | null) => {
            options?.signal?.throwIfAborted();
            // C65 A (5): the documented action answered an empty schedule and
            // the old typoed one answered no schedule at all — a panel that
            // does not know it (its account summary, `{}`). The provider has
            // listed nothing for this stream, as with an unsupported action;
            // a legacy outage (a status, the network) stays a failure.
            if (primary && unreadable.has(error)) return primary;
            if (unsupported(error?.status)) {
                if (primary || unsupported(primaryError?.status))
                    return primary ?? [];
                throw primaryError;
            }
            throw error;
        });
        if (!legacy.length && !primary && !unsupported(primaryError?.status))
            throw primaryError;
        return legacy;
    }

    /**
     * An EPG answer, and the code that reads it. That code is loaded with the
     * first guide only: asked for after the answer, it would hold it back.
     */
    private async sendEpgRequest(
        credentials: XtreamCredentials,
        options: XtreamRequestOptions | undefined,
        params: Record<string, string | number>
    ) {
        const [response, { XtreamEpgNormalizer }] = await Promise.all([
            this.sendRequest<EpgResponse>(credentials, params, options),
            import('../xtream-epg-normalizer'),
        ]);
        options?.signal?.throwIfAborted();
        return { response, normalizer: new XtreamEpgNormalizer() };
    }

    /**
     * Send request via IPC to avoid CORS issues
     */
    private async sendRequest<TResponse>(
        credentials: XtreamCredentials,
        params: Record<string, string | number>,
        {
            signal,
            requestId,
            sessionId,
            suppressErrorLog,
        }: XtreamRequestOptions = {}
    ): Promise<TResponse> {
        signal?.throwIfAborted();
        const principal = normalizeXtreamServerUrl(credentials.serverUrl);
        const server = { serverUrl: principal, username: credentials.username };
        const backups = this.mirrors.backupsFor(server);
        // C96-2 B: the account info always asks the principal first, so the
        // app returns to it once it answers again; everything else goes to
        // the address that served last. The others follow, in order.
        const isAccountAction = (
            XTREAM_ACCOUNT_ACTIONS as readonly (string | null)[]
        ).includes(
            params['action'] === undefined ? null : String(params['action'])
        );
        const normalizedUrl =
            backups.length === 0 || isAccountAction
                ? principal
                : this.mirrors.activeServer(server);
        const fallbackUrls = [principal, ...backups].filter(
            (url) => url !== normalizedUrl
        );
        const userAgent = credentials.userAgent?.trim();
        const serializedParams: Record<string, string> = {
            username: credentials.username.trim(),
            password: credentials.password.trim(),
        };
        for (const [key, value] of Object.entries(params)) {
            serializedParams[key] = String(value);
        }

        const request = async () => {
            signal?.throwIfAborted();
            return this.dataService.sendIpcEvent(
                XTREAM_REQUEST,
                {
                    url: normalizedUrl,
                    ...(userAgent && { userAgent }),
                    params: serializedParams,
                    requestId,
                    sessionId,
                    suppressErrorLog,
                    ...(backups.length > 0 && { fallbackUrls }),
                },
                ...(signal ? ([signal] as const) : [])
            );
        };
        const isEpg = [
            XtreamCodeActions.GetShortEpg,
            XtreamCodeActions.GetSimpleDataTable,
            XtreamCodeActions.GetSimpleDateTable,
        ].includes(params['action'] as XtreamCodeActions);
        const response = (await (isEpg
            ? this.epgPreferences.run<unknown>(request, {
                  payload: { epg_listings: [] },
              })
            : request())) as {
            code?: string;
            message?: string;
            payload?: unknown;
            servedBy?: unknown;
            status?: number;
            type?: string;
        };
        signal?.throwIfAborted();

        // The IPC layer catches errors and returns { type: 'ERROR', message, status }
        // instead of rejecting. Convert that back into a thrown error so callers
        // can handle it with .catch() / try-catch.
        if (
            response?.type === 'ERROR' ||
            (!response?.payload && response?.message)
        ) {
            throw Object.assign(
                new Error(response?.message ?? 'Request failed'),
                {
                    code: response?.code,
                    status: response?.status,
                }
            );
        }

        // Only a real answer says who served: a skipped EPG request (its
        // placeholder carries no `servedBy`) keeps the active address.
        if (typeof response?.servedBy === 'string') {
            this.mirrors.noteServedBy(server, response.servedBy);
        }

        return response?.payload as TResponse;
    }

    private hasAccountInfoPayload(
        response: XtreamAccountInfo | null | undefined
    ): boolean {
        return Boolean(response?.user_info);
    }
}
