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
        // jsdom has no `scrollTo` on an element, unless a test gives it one.
        this.host.scrollTo?.({ top });
    }
    /** Told that its page is kept under a sheet. */
    aside = false;
    setAside(aside: boolean): void {
        this.aside = aside;
    }
    /** The cards the page asked to show whole, focus back on them. */
    readonly revealedCards: HTMLElement[] = [];
    revealCard(card: HTMLElement): void {
        this.revealedCards.push(card);
    }
    /** How many size changes asked to keep the title at the top (C123 2). */
    keptTopTitles = 0;
    /** The title at the top the grid reports (4-12-RETOUR-REGLAGES-F4). */
    reportedTopTitle: {
        key: string;
        layout: string;
        fromLine: number;
    } | null = null;
    /** Whether its card is drawn: the title comes back, not the px. */
    titleDrawn = false;
    /** The titles the page asked to bring back. */
    readonly restoredTopTitles: object[] = [];
    readonly topTitle = {
        keep: (change: () => void): void => {
            this.keptTopTitles += 1;
            change();
        },
        anchor: () => this.reportedTopTitle,
        restore: (anchor: object): boolean => {
            this.restoredTopTitles.push(anchor);
            return this.titleDrawn;
        },
    };
    readonly isLoading = input<boolean>();
    readonly isAppending = input<boolean>();
    readonly appendError = input<boolean>();
    readonly items = input<unknown[]>();
    readonly searchTerm = input<string>('');
    readonly type = input<string>('');
    readonly auroraCards = input(false);
    /** The rows near the screen only (5-FICHE-QUITTEE-LISTE-REVIENT-F3). */
    readonly nearRows = input(false);
    /** The list view (C61 2 B). */
    readonly listRows = input(false);
    /** The cards' stars (C68 A). */
    readonly favoriteIds = input<ReadonlySet<string> | null>(null);
    /** The titles in one of his lists, their bookmark lit (idea 122). */
    readonly listedIds = input<ReadonlySet<string> | null>(null);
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

/**
 * The title the cases note at that offset, put back twice at that one place:
 * in the render that draws the list, then two frames later.
 */
export function titlePutBackTwice(scrollTop: number) {
    const title = { key: '42', layout: '4x190', fromLine: -42, scrollTop };
    return [title, title];
}
