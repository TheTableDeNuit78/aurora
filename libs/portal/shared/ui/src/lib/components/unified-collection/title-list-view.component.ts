import {
    ChangeDetectionStrategy,
    Component,
    inject,
    input,
    output,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { OnTouchPipe } from '@iptvnator/pipes';
import {
    PORTAL_SHEET_PREFETCH,
    type UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { ContentCardComponent } from '../content-card/content-card.component';
import { prefetchCollectionSheet } from './unified-collection-prefetch';
import type {
    OpenedTitleList,
    TitleListsScreen,
} from './unified-collection-title-lists';

/**
 * Idea 122: one of his lists, open on the Favourites page — its name, how
 * many titles, « Renommer » and « Supprimer » under « ⋮ », then its films and
 * series on the page's own jaquettes, whose lit bookmark takes them off.
 */
@Component({
    selector: 'app-title-list-view',
    imports: [
        ContentCardComponent,
        MatIconButton,
        MatIconModule,
        MatMenuModule,
        OnTouchPipe,
        TranslatePipe,
    ],
    templateUrl: './title-list-view.component.html',
    // The families' sheets first: the same head, jaquettes, gutter and scroll.
    styleUrls: [
        './unified-favorites-families.component.scss',
        './unified-favorites-families-phone.scss',
        './title-list-view.component.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TitleListViewComponent {
    readonly list = input.required<OpenedTitleList>();
    readonly screen = input.required<TitleListsScreen>();
    readonly searchTerm = input('');
    readonly itemSelected = output<UnifiedCollectionItem>();

    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });

    protected onCardPrefetch(
        item: UnifiedCollectionItem,
        urgent: boolean
    ): void {
        prefetchCollectionSheet(this.sheetPrefetch, item, urgent);
    }
}
