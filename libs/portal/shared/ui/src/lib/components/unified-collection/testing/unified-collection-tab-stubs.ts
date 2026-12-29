import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import {
    FavoritesChannelSortMode,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';

/**
 * Empty stand-ins for the page's two tab bodies, so the page suite renders
 * only the page itself; kept apart so the suite stays under the file-length
 * budget.
 */
@Component({
    selector: 'app-unified-live-tab',
    template: '',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StubUnifiedLiveTabComponent {
    readonly items = input.required<UnifiedCollectionItem[]>();
    readonly mode = input<'favorites' | 'recent'>('favorites');
    readonly searchTerm = input('');
    readonly autoOpenItem = input<unknown>(null);
    readonly favoriteUids = input<ReadonlySet<string>>(new Set<string>());
    readonly sortMode = input<FavoritesChannelSortMode>('custom');
    readonly isSidebarCollapsed = input(false);
    readonly reloading = input(false);

    readonly removeItem = output<UnifiedCollectionItem>();
    readonly favoriteToggled = output<UnifiedCollectionItem>();
    readonly reorderItems = output<UnifiedCollectionItem[]>();
    readonly itemPlayed = output<UnifiedCollectionItem>();
    readonly autoOpenHandled = output<void>();
    readonly restoreSidebarRequested = output<void>();
}

@Component({
    selector: 'app-unified-grid-tab',
    // The box its cards scroll in, which the page finds by this name.
    template: '<div data-collection-list></div>',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StubUnifiedGridTabComponent {
    readonly items = input.required<UnifiedCollectionItem[]>();
    readonly mode = input<'favorites' | 'recent'>('favorites');
    readonly contentType = input<'movie' | 'series'>('movie');
    readonly searchTerm = input('');

    readonly itemSelected = output<UnifiedCollectionItem>();
    readonly removeItem = output<UnifiedCollectionItem>();
}

/** Favourites' « Tout » (T14 F4): its families, the page's third body. */
@Component({
    selector: 'app-unified-favorites-families',
    template: '',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StubUnifiedFavoritesFamiliesComponent {
    readonly items = input.required<readonly UnifiedCollectionItem[]>();
    readonly searchTerm = input('');
    readonly sortMode = input<FavoritesChannelSortMode>('custom');

    readonly channelOpened = output<UnifiedCollectionItem>();
    readonly itemSelected = output<UnifiedCollectionItem>();
    readonly removeItem = output<UnifiedCollectionItem>();
}
