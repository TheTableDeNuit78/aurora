import {
    createScrollPositionPreserver,
    focusLiveChannels,
} from '@iptvnator/ui/components';
import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    input,
    NgZone,
    output,
    signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatIcon } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { TranslatePipe } from '@ngx-translate/core';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { stripCategoryLabel } from '@iptvnator/shared/interfaces';
import { followMedia, touchPhone } from '@iptvnator/workspace/shell/util';
import { CONTEXT_DRAWER_MEDIA } from '../../workspace-shell/components/workspace-shell-context-sidebar/drawer-layout';
import { keepListEndInWindow } from './category-list-room';
import { groupCategoriesByPrefix } from './category-prefix-groups';
import { WorkspaceContextErrorViewComponent } from './workspace-context-error-view.component';

export interface WorkspaceCategoryViewItem {
    readonly category_id?: string | number;
    readonly category_name?: string;
    readonly count?: number;
    readonly id?: string | number;
    /**
     * Translation key of an entry the app adds itself (a provider's "All"
     * genre); rendered through the pipe so a language switch re-labels it.
     */
    readonly labelKey?: string;
    readonly name?: string;
}

@Component({
    selector: 'app-workspace-context-category-view',
    imports: [
        MatIcon,
        MatListModule,
        NgTemplateOutlet,
        TranslatePipe,
        WorkspaceContextErrorViewComponent,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './workspace-context-category-view.component.html',
    styleUrls: [
        './workspace-context-category-view.component.scss',
        // The phone's category page (T-CATEGORIES), after the PC's.
        './workspace-context-category-view-phone.scss',
    ],
    host: { '[class.is-showcase]': 'showcase()' },
})
export class WorkspaceContextCategoryViewComponent {
    readonly items = input<ReadonlyArray<WorkspaceCategoryViewItem>>([]);
    readonly selectedCategoryId = input<string | number | null | undefined>();
    readonly itemCounts = input<Map<number, number>>(new Map());
    readonly showCounts = input(false);
    readonly countDisplayMode = input<'loading' | 'ready'>('ready');
    /**
     * When true, items without an entry in `itemCounts` render no badge at
     * all instead of "0" — used for Stalker censored (adult) genres whose
     * real channel count is unknown to the full-list cache.
     */
    readonly omitMissingCounts = input(false);
    readonly interactionEnabled = input(true);
    readonly statusText = input('');
    /**
     * The in-flow shell rail takes part in the live-TV column keyboard
     * contract: it is `#portal-categories` (ArrowLeft from the channels pane
     * lands on the selected category) and ArrowRight on that category hands
     * focus to `#live-channels`. The same view stamped into the categories
     * popover must opt out: the dialog's focus trap would bounce that
     * handoff back into the dialog, and a second `#portal-categories` would
     * shadow the folded rail's.
     */
    readonly columnHandoff = input(true);
    /**
     * Films' showcase (T7a F3): the old Aurora's category buttons, plain
     * lines of text without counts (films.md § 2.4, § 5.3).
     */
    readonly showcase = input(false);
    /**
     * A phone held upright (`TOUCH_PHONE_MEDIA`), followed as it turns: the
     * showcase becomes the phone's category page (T-CATEGORIES), its counts
     * shown at the end of each row, as its mock-up.
     */
    readonly phone = touchPhone();
    /**
     * The categories the grouped column puts at its bottom (Direct: the
     * platforms and the 4K ones), `null` for none. The flat list already
     * has them last.
     */
    readonly sinks = input<
        ((item: WorkspaceCategoryViewItem) => boolean) | null
    >(null);

    /**
     * The showcase column's groups (C69 A, Hugo 18 Nov 2026 at 14:00): a
     * long list by its providers' prefixes, as the old column did
     * (films.md § 2.4); `null` keeps it flat. IPTVnator's own column, out
     * of the showcase, stays as it was.
     */
    readonly prefixGroups = computed(() =>
        this.showcase()
            ? groupCategoriesByPrefix(
                  this.items(),
                  (item) => (item.labelKey ? '' : this.categoryName(item)),
                  this.sinks() ?? undefined
              )
            : null
    );
    /** The folded groups: all open at first, as the old column's were. */
    private readonly foldedGroups = signal<ReadonlySet<string>>(new Set());

    isGroupFolded(prefix: string): boolean {
        return this.foldedGroups().has(prefix);
    }

    toggleGroup(prefix: string): void {
        this.foldedGroups.update((folded) => {
            const next = new Set(folded);
            if (!next.delete(prefix)) {
                next.add(prefix);
            }
            return next;
        });
    }

    categoryName(item: WorkspaceCategoryViewItem): string {
        return item.category_name || item.name || '';
    }

    /** A grouped category's name, without the prefix its header shows. */
    groupedName(item: WorkspaceCategoryViewItem): string {
        return stripCategoryLabel(this.categoryName(item));
    }

    onCategoryKeydown(event: KeyboardEvent): void {
        // A method, not an inline `&&`: an event binding whose expression
        // evaluates to `false` makes Angular call preventDefault().
        if (this.columnHandoff()) {
            focusLiveChannels(event);
        }
    }

    private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);

    readonly categoryClicked = output<WorkspaceCategoryViewItem>();

    private readonly scrollPosition = createScrollPositionPreserver(
        inject(DestroyRef)
    );

    constructor() {
        // The showcase the column starts below gives its height after the
        // column's first render: back on Films from another screen, the row
        // was judged with the column at the top, then went under the window's
        // foot with it. It is judged again as that height comes, until the
        // list is touched or the page left (a sheet's Back finds it as it was).
        const layout = inject(CatalogShowcaseLayoutService);
        // Films and Séries on a phone: this column is a drawer no button opens,
        // their categories are a dialog. Looking at its lines laid the whole
        // page out at each chip tapped, before the picture of its films
        // (5-TEL-FILMS-CATEGORIE-123MS-F1). Direct's slides in; wider than a
        // drawer, the column is in the page.
        const drawer = followMedia(CONTEXT_DRAWER_MEDIA);
        const neverShown = computed(
            () =>
                this.showcase() &&
                this.phone() &&
                drawer() &&
                !layout.fixedLead()
        );
        let following = false;
        let revealedLead = 0;
        const measureRoom = keepListEndInWindow({
            list: this.hostEl.nativeElement,
            zone: inject(NgZone),
            destroyRef: inject(DestroyRef),
            touched: () => {
                following = false;
            },
        });

        // Keep the selected category in view, but only when it is not
        // already: a plain effect can read the DOM before the new selection
        // has rendered (so it centres the PREVIOUS category, often deep in
        // the list), and centring a row the user just clicked — already
        // fully visible — yanks the rail away from the rows around it, so
        // the next pick starts with scrolling back. Read the row after the
        // render instead, and leave a fully visible row where it is.
        let revealedSelection: string | number | null | undefined;
        afterRenderEffect(() => {
            if (neverShown()) {
                // Shown again, it goes to its line as at its first render.
                revealedSelection = undefined;
                return;
            }
            const selectedCategory = this.selectedCategoryId();
            // Track the rows too: while they are still loading there is no
            // selected row to reveal, and their arrival must retry.
            this.items();
            const inPage = this.showcase() && !this.phone();
            const lead = inPage ? layout.leadHeight() : 0;
            if (selectedCategory == null) {
                this.scrollPosition.cancel();
                // A cleared selection must not leave its reveal behind:
                // when the same category is selected again (e.g. a search
                // that matched nothing is cleared) it is revealed afresh.
                revealedSelection = undefined;
                return;
            }
            const again = selectedCategory === revealedSelection;
            if (again && !lead && revealedLead) following = false;
            if (again && (!following || lead === revealedLead)) {
                return;
            }
            this.scrollPosition.cancel();

            const container = this.hostEl.nativeElement;
            // Follow the rendered selection: Electron selects by SQLite
            // ID, while data-category-id can contain a provider ID that
            // coincides with a different row's SQLite ID.
            const selected = container.querySelector<HTMLElement>(
                '.category-item[aria-current="true"]'
            );
            if (!selected) {
                return;
            }

            revealedSelection = selectedCategory;
            revealedLead = lead;
            following = true;
            if (lead) measureRoom();

            const containerRect = container.getBoundingClientRect();
            const selectedRect = selected.getBoundingClientRect();
            // What shows of the list stops at the window's foot; a window too
            // low for one line of it keeps the list's own, for when it rises.
            const inWindow = window.innerHeight - containerRect.top;
            const shown =
                lead && inWindow >= selectedRect.height
                    ? Math.min(containerRect.height, inWindow)
                    : containerRect.height;
            if (
                selectedRect.top >= containerRect.top &&
                selectedRect.bottom <= containerRect.top + shown
            ) {
                // Fully visible — but an earlier reveal may still be
                // smooth-scrolling towards the previous selection; stop
                // it here so it cannot carry this row out of view. Its own
                // reveal goes on to its end.
                if (!again) this.scrollPosition.preserve(container);
                return;
            }

            const targetTop =
                container.scrollTop +
                (selectedRect.top - containerRect.top) -
                shown / 2 +
                selectedRect.height / 2;
            const maxScrollTop = Math.max(
                0,
                container.scrollHeight - container.clientHeight
            );

            // At once while the showcase's height is still to come, or as it
            // comes: a slide under way would end where it was first aimed.
            container.scrollTo({
                behavior: again || (inPage && !lead) ? 'instant' : 'smooth',
                top: Math.min(maxScrollTop, Math.max(0, targetTop)),
            });
        });
    }

    isSelected(item: WorkspaceCategoryViewItem): boolean {
        const selectedCategory = this.selectedCategoryId();
        const itemId = item.category_id ?? item.id;
        return (
            selectedCategory != null &&
            String(selectedCategory) === String(itemId)
        );
    }

    getItemCount(item: WorkspaceCategoryViewItem): number {
        const itemId = Number(item.id ?? item.category_id);
        return this.itemCounts().get(itemId) ?? 0;
    }

    hasItemCount(item: WorkspaceCategoryViewItem): boolean {
        if (!this.omitMissingCounts()) {
            return true;
        }

        // NaN (from the "*" all-category id) is a valid Map key here.
        return this.itemCounts().has(Number(item.id ?? item.category_id));
    }

    onCategoryClick(item: WorkspaceCategoryViewItem): void {
        if (!this.interactionEnabled()) {
            return;
        }

        this.categoryClicked.emit(item);
    }
}
