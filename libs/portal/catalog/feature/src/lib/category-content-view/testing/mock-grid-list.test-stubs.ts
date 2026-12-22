import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    TemplateRef,
    forwardRef,
    inject,
    input,
    output,
} from '@angular/core';
import { GridListComponent } from '@iptvnator/portal/shared/ui';

/**
 * The page's grid in its specs (`category-content-view.component.spec.ts`
 * and the cases it registers): every input the page binds, none of the real
 * grid's cards.
 */
@Component({
    selector: 'app-grid-list',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    // The real grid's slot for the featured title above its cards.
    template: '<ng-content select="[gridListLead]" />',
    providers: [
        {
            provide: GridListComponent,
            useExisting: forwardRef(() => MockGridListComponent),
        },
    ],
})
export class MockGridListComponent {
    private readonly host: HTMLElement = inject(ElementRef).nativeElement;
    restoreScrollPosition(top: number): void {
        this.host.scrollTo({ top });
    }
    readonly refinementActive = input(false);
    readonly refinementEmptyKey = input('');
    readonly refinementClearKey = input('');
    readonly sourceHasMore = input(false);
    readonly loadMorePaused = input(false);
    readonly continueLoading = output<void>();
    readonly clearRefinement = output<void>();
    readonly isLoading = input<boolean>();
    readonly isAppending = input<boolean>();
    readonly appendError = input<boolean>();
    readonly items = input<unknown[]>();
    readonly searchTerm = input<string>('');
    readonly type = input<string>('');
    readonly auroraCards = input(false);
    /** The list view (C61 2 B). */
    readonly listRows = input(false);
    /** The cards' stars (C68 A). */
    readonly favoriteIds = input<ReadonlySet<string> | null>(null);
    /** The muted films' faded cards (C72 A). */
    readonly mutedIds = input<ReadonlySet<string> | null>(null);
    /** The account the cards' closing country is compared with (D798). */
    readonly countryScope = input<readonly object[] | null>(null);
    readonly countryLanguage = input('en');
    /** Each category's name, for a card without a language tag (D1202). */
    readonly categoryNames = input<ReadonlyMap<string, string> | null>(null);
    /** The account's opened sheets, whose cards lose « NOUVEAU » (idée 22). */
    readonly openedIds = input<ReadonlySet<string> | null>(null);
    /** The hint of a watched film's « ✓ VU » (S2-13). */
    readonly seenHintKey = input('WORKSPACE.SEEN_BADGE.HINT');
    readonly emptyTemplate = input<TemplateRef<unknown> | null>(null);
    readonly favoriteToggled = output<unknown>();
    readonly itemClicked = output<unknown>();
    /** C145 d2: a card's sheet asked ahead. */
    readonly itemPrefetch = output<{ item: unknown; urgent: boolean }>();
    readonly retryLoadMore = output<void>();
    /** A card's menu asked for (C73 B). */
    readonly cardMenuRequested = output<unknown>();
}
