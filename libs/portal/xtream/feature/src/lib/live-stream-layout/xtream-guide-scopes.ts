import {
    PortalCategorySortMode,
    sortPortalCategoryItems,
} from '@iptvnator/portal/shared/util';
import {
    isSunkLiveCategoryName,
    sinkStreamingPlatforms,
} from '@iptvnator/portal/xtream/data-access';
import type { EpgGuideScope } from '@iptvnator/ui/epg';
import type { TranslateService } from '@ngx-translate/core';
import { xtreamCategoryKey } from './xtream-live-channel-navigation.service';

/** What the guide reads of a live category. */
export interface XtreamGuideCategory {
    readonly category_id?: string | number | null;
    readonly id?: string | number | null;
    readonly category_name?: string;
    readonly name?: string;
}

/** A category's name, as Direct's column reads it. */
export function xtreamGuideCategoryName(category: XtreamGuideCategory): string {
    return category.category_name ?? category.name ?? '';
}

/**
 * The guide's category scopes in the order of Direct's column: its category
 * sort, then the streaming platforms' categories last (C84 A, Hugo 19 Nov 2026
 * at 17:50). Seen in the exe on 20 Nov 2026: « Chaînes affichées » listed
 * them where the provider put them. The 4K / 8K / UHD categories go last with
 * them (Hugo, 27 Nov 2026 at 02:38: « tous les trucs 4K […] vont tout en bas »).
 */
export function xtreamGuideGroupScopes(
    categories: readonly XtreamGuideCategory[],
    sortMode: PortalCategorySortMode
): EpgGuideScope[] {
    const sorted = sortPortalCategoryItems(
        categories,
        sortMode,
        xtreamGuideCategoryName
    );
    return sinkStreamingPlatforms(sorted, (category) =>
        isSunkLiveCategoryName(xtreamGuideCategoryName(category))
    ).map((category) => ({
        id: xtreamCategoryKey(category.category_id ?? category.id),
        label: xtreamGuideCategoryName(category),
        kind: 'group',
    }));
}

/** All its channels, his favorites, then its categories. */
export function xtreamGuideScopes(
    translate: Pick<TranslateService, 'instant'>,
    categories: readonly XtreamGuideCategory[],
    sortMode: PortalCategorySortMode
): EpgGuideScope[] {
    return [
        {
            id: 'all',
            label: translate.instant('CHANNELS.ALL_CHANNELS'),
            kind: 'all',
        },
        {
            id: 'favorites',
            label: translate.instant('CHANNELS.FAVORITES'),
            kind: 'favorites',
        },
        ...xtreamGuideGroupScopes(categories, sortMode),
    ];
}
