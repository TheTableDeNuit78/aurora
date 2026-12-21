import {
    XtreamVodDetails,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import { XtreamCredentials } from '../services/xtream-api.service';
import { resolveXtreamVodPlaybackSource } from '../services/xtream-vod-playback-source';
import {
    buildXtreamVodSelection,
    findXtreamVodCatalogItem,
    resolveXtreamVodCatalogCategoryIds,
    XtreamVodCatalogCategory,
    XtreamVodSelection,
} from './xtream-vod-selection';

type PlaylistId = string | null | undefined;

export { createXtreamDetailsRequestGuard } from './xtream-details-request-guard';

interface RecoverXtreamVodCatalogItemOptions {
    readonly apiService: {
        getVodStream(
            credentials: XtreamCredentials,
            vodId: string | number,
            categoryId: string | number
        ): Promise<XtreamVodStream | null>;
    };
    readonly currentCategories: readonly XtreamVodCatalogCategory[];
    readonly credentials: XtreamCredentials;
    readonly dataSource: {
        getAllCategories(
            playlistId: string,
            type: 'movies'
        ): Promise<readonly XtreamVodCatalogCategory[]>;
        getCategories(
            playlistId: string,
            credentials: XtreamCredentials,
            type: 'vod'
        ): Promise<readonly XtreamVodCatalogCategory[]>;
    };
    readonly isCurrent: () => boolean;
    readonly playlistId: string;
    readonly routeCategoryId: string | number;
    readonly vodId: string | number;
}

interface ResolveXtreamVodDetailsSelectionOptions extends Omit<
    RecoverXtreamVodCatalogItemOptions,
    'currentCategories'
> {
    readonly currentCategories: readonly XtreamVodCatalogCategory[];
    readonly currentCategoriesPlaylistId: PlaylistId;
    readonly currentStreams: readonly XtreamVodStream[];
    readonly currentStreamsPlaylistId: PlaylistId;
    readonly vodDetails: XtreamVodDetails;
}

export interface ResolveXtreamVodDetailsSelectionResult {
    readonly recovery: Promise<XtreamVodDetailsRecoveryResult> | null;
    readonly selection: XtreamVodSelection;
}

export interface XtreamVodDetailsRecoveryResult {
    readonly recoveredCatalogItem: XtreamVodStream | null;
    readonly recoveryError?: unknown;
    readonly selection: XtreamVodSelection;
}

export function applyRecoveredXtreamVodCatalogItem(
    currentSelection: {
        readonly [key: string]: unknown;
        readonly stream_id?: string | number;
        readonly xtream_id?: number;
    } | null,
    recoveredCatalogItem: XtreamVodStream | null,
    vodId: string | number
): XtreamVodSelection | null {
    const currentVodId =
        currentSelection?.xtream_id ?? currentSelection?.stream_id;
    if (
        !currentSelection ||
        !recoveredCatalogItem ||
        Number(currentVodId) !== Number(vodId)
    ) {
        return null;
    }

    return buildXtreamVodSelection(
        currentSelection as XtreamVodDetails,
        undefined,
        vodId,
        recoveredCatalogItem
    );
}

/**
 * C145 d1: the sheet on screen with the playback source of a fresher answer
 * — stream, format, direct link — so « Lire » never plays what the provider
 * has since changed; null when it would play the same, or when the fresher
 * answer names no source of its own for this film (what plays now stays).
 */
export function withNewerXtreamVodPlaybackSource<
    T extends { readonly [key: string]: unknown },
>(current: T, newer: XtreamVodDetails, vodId: string | number): T | null {
    const fresh = resolveXtreamVodPlaybackSource(
        newer as Parameters<typeof resolveXtreamVodPlaybackSource>[0]
    );
    if (!fresh || fresh.streamId !== Number(vodId)) return null;
    const now = resolveXtreamVodPlaybackSource(
        current as unknown as Parameters<
            typeof resolveXtreamVodPlaybackSource
        >[0]
    );
    if (
        now &&
        now.streamId === fresh.streamId &&
        now.containerExtension === fresh.containerExtension &&
        (now.directSource ?? '') === (fresh.directSource ?? '')
    )
        return null;
    const source = {
        stream_id: fresh.streamId,
        container_extension: fresh.containerExtension,
        direct_source: fresh.directSource ?? '',
    };
    const movieData = current['movie_data'];
    return {
        ...current,
        ...(movieData && typeof movieData === 'object'
            ? { movie_data: { ...movieData, ...source } }
            : {}),
        ...source,
    };
}

/** C145 d1: the sheet on screen given a fresher answer's playback source. */
export function applyNewerXtreamVodPlaybackSource<
    T extends { readonly [key: string]: unknown },
>(
    store: { selectedItem(): T | null; setSelectedItem(item: T): void },
    newer: XtreamVodDetails,
    vodId: string | number
): void {
    const current = store.selectedItem();
    const patched = current
        ? withNewerXtreamVodPlaybackSource(current, newer, vodId)
        : null;
    if (patched) store.setSelectedItem(patched);
}

export async function recoverXtreamVodCatalogItem({
    apiService,
    currentCategories,
    credentials,
    dataSource,
    isCurrent,
    playlistId,
    routeCategoryId,
    vodId,
}: RecoverXtreamVodCatalogItemOptions): Promise<XtreamVodStream | null> {
    if (!isCurrent()) {
        return null;
    }

    const attemptedCategoryIds = new Set<number>();
    const findInCategories = async (
        categories: readonly XtreamVodCatalogCategory[]
    ): Promise<XtreamVodStream | null> => {
        const providerCategoryIds = resolveXtreamVodCatalogCategoryIds(
            categories,
            routeCategoryId
        );
        for (const providerCategoryId of providerCategoryIds) {
            const normalizedProviderId = Number(providerCategoryId);
            if (attemptedCategoryIds.has(normalizedProviderId)) {
                continue;
            }
            attemptedCategoryIds.add(normalizedProviderId);
            if (!isCurrent()) {
                return null;
            }

            const item = await apiService.getVodStream(
                credentials,
                vodId,
                providerCategoryId
            );
            if (!isCurrent()) {
                return null;
            }
            if (item) {
                return item;
            }
        }

        return null;
    };

    let item = await findInCategories(currentCategories);
    if (item || !isCurrent()) {
        return item;
    }

    const persistedCategories = await dataSource.getAllCategories(
        playlistId,
        'movies'
    );
    if (!isCurrent()) {
        return null;
    }
    item = await findInCategories(persistedCategories);
    if (item || !isCurrent()) {
        return item;
    }

    const categories = await dataSource.getCategories(
        playlistId,
        credentials,
        'vod'
    );
    if (!isCurrent()) {
        return null;
    }

    return findInCategories(categories);
}

export function resolveXtreamVodDetailsSelection({
    currentCategories,
    currentCategoriesPlaylistId,
    currentStreams,
    currentStreamsPlaylistId,
    vodDetails,
    ...recoveryOptions
}: ResolveXtreamVodDetailsSelectionOptions): ResolveXtreamVodDetailsSelectionResult {
    const catalogItem =
        currentStreamsPlaylistId === recoveryOptions.playlistId
            ? findXtreamVodCatalogItem(currentStreams, recoveryOptions.vodId)
            : undefined;
    const selection = buildXtreamVodSelection(
        vodDetails,
        catalogItem,
        recoveryOptions.vodId
    );

    if (resolveXtreamVodPlaybackSource(selection)) {
        return { recovery: null, selection };
    }

    const recovery = recoverXtreamVodCatalogItem({
        ...recoveryOptions,
        currentCategories:
            currentCategoriesPlaylistId === recoveryOptions.playlistId
                ? currentCategories
                : [],
    })
        .then((recoveredCatalogItem) => ({
            recoveredCatalogItem,
            selection: recoveredCatalogItem
                ? buildXtreamVodSelection(
                      vodDetails,
                      catalogItem,
                      recoveryOptions.vodId,
                      recoveredCatalogItem
                  )
                : selection,
        }))
        .catch((recoveryError: unknown) => ({
            recoveredCatalogItem: null,
            recoveryError,
            selection,
        }));

    return {
        recovery,
        selection,
    };
}
