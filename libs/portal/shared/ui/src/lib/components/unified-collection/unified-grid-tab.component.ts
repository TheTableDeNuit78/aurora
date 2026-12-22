import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    CollectionContentType,
    PORTAL_SHEET_PREFETCH,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { ContentCardComponent } from '../content-card/content-card.component';
import {
    foldSearchText,
    isCatalogUnavailable,
} from '@iptvnator/shared/interfaces';
import { prefetchCollectionSheet } from './unified-collection-prefetch';
import { collectionItemHolds } from './unified-collection-search';

@Component({
    selector: 'app-unified-grid-tab',
    templateUrl: './unified-grid-tab.component.html',
    styleUrl: './unified-grid-tab.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ContentCardComponent, MatIconModule, TranslatePipe],
})
export class UnifiedGridTabComponent {
    readonly items = input.required<UnifiedCollectionItem[]>();
    readonly mode = input<'favorites' | 'recent'>('favorites');
    readonly contentType = input<CollectionContentType>('movie');
    readonly searchTerm = input('');

    readonly removeItem = output<UnifiedCollectionItem>();
    readonly itemSelected = output<UnifiedCollectionItem>();

    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });

    private readonly normalizedSearchTerm = computed(() =>
        foldSearchText(this.searchTerm().trim())
    );
    /**
     * Search results are identified by the name the user typed, so a
     * filtered grid keeps its titles even under the posters-only wall.
     */
    readonly hasActiveSearch = computed(
        () => this.normalizedSearchTerm().length > 0
    );

    readonly filteredItems = computed(() => {
        const term = this.normalizedSearchTerm();
        const all = this.items();
        return term
            ? all.filter((item) => collectionItemHolds(item, term))
            : all;
    });

    readonly isUnavailable = isCatalogUnavailable;

    onCardClick(item: UnifiedCollectionItem): void {
        if (isCatalogUnavailable(item)) return;
        this.itemSelected.emit(item);
    }

    /** C145 d2: a saved title rested on, or pressed, asks for its sheet. */
    onCardPrefetch(item: UnifiedCollectionItem, urgent: boolean): void {
        prefetchCollectionSheet(this.sheetPrefetch, item, urgent);
    }

    onRemove(item: UnifiedCollectionItem): void {
        this.removeItem.emit(item);
    }

    trackByUid(_: number, item: UnifiedCollectionItem): string {
        return item.uid;
    }
}
