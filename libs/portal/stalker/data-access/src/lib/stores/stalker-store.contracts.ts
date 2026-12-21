import { PlaylistMeta, StalkerPortalItem } from '@iptvnator/shared/interfaces';
import {
    StalkerCategoryItem,
    StalkerContentItem,
    StalkerSeason,
    StalkerVodSeriesSeason,
    StalkerVodSource,
} from '../models';

// Aurora has no radio (Hugo, 17 Nov 2026 at 03:28: « pour la radio, ouais, si
// tu peux tout enlever »): the portal's radio section is not browsed.
export type StalkerContentType = 'vod' | 'series' | 'itv';

export interface ResourceState<T> {
    value(): T;
    isLoading(): boolean;
    error(): unknown;
    /** Re-runs the loader with the current params (append retry). */
    reload(): boolean;
}

export interface StalkerPortalStoreContract {
    currentPlaylist(): PlaylistMeta | undefined;
}

export interface StalkerSelectionStoreContract {
    selectedContentType(): StalkerContentType;
    selectedCategoryId(): string | null | undefined;
    selectedVodId(): string | undefined;
    selectedSerialId(): string | undefined;
    selectedItvId(): string | undefined;
    page(): number;
    searchPhrase(): string;
    selectedItem(): StalkerVodSource | null | undefined;
}

export interface StalkerCategorySliceContract {
    vodCategories(): StalkerCategoryItem[];
    seriesCategories(): StalkerCategoryItem[];
    itvCategories(): StalkerCategoryItem[];
}

export interface StalkerContentFeatureStoreContract
    extends
        StalkerPortalStoreContract,
        StalkerSelectionStoreContract,
        StalkerCategorySliceContract {
    getContentResource: ResourceState<StalkerContentItem[]>;
    categoryResource: ResourceState<StalkerCategoryItem[]>;
}

export interface StalkerSeriesFeatureStoreContract
    extends
        StalkerPortalStoreContract,
        Pick<
            StalkerSelectionStoreContract,
            'selectedContentType' | 'selectedItem' | 'selectedSerialId'
        > {
    serialSeasonsResource: ResourceState<StalkerSeason[]>;
    vodSeriesSeasonsResource: ResourceState<StalkerVodSeriesSeason[]>;
}

export type StalkerRecentlyViewedItem = StalkerPortalItem & {
    id: string | number;
    title: string;
};

export interface StalkerPlayerFeatureStoreContract
    extends
        StalkerPortalStoreContract,
        Pick<
            StalkerSelectionStoreContract,
            'selectedContentType' | 'selectedItem'
        > {}

export interface StalkerEpgFeatureStoreContract
    extends
        StalkerPortalStoreContract,
        Pick<StalkerSelectionStoreContract, 'selectedItvId'> {}
