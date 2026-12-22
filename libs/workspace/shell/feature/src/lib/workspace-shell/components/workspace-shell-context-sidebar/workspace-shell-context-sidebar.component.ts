import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    inject,
    input,
    untracked,
    viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ResizableDirective } from '@iptvnator/ui/components';
import {
    CatalogShowcaseCategories,
    CatalogShowcaseLayoutService,
    focusIfFocusLost,
    LiveLayoutSidebarStateService,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    touchPhone,
    WorkspaceShellContextDrawerService,
    WorkspacePortalContext,
    WorkspaceShellContextPanel,
} from '@iptvnator/workspace/shell/util';
import { WorkspaceCollectionContextPanelComponent } from '../../../workspace-context-panel/workspace-collection-context-panel.component';
import { WorkspaceContextPanelComponent } from '../../../workspace-context-panel/workspace-context-panel.component';
import { WorkspaceSettingsContextPanelComponent } from '../../../workspace-context-panel/workspace-settings-context-panel.component';
import { WorkspaceSourcesFiltersPanelComponent } from '../../../workspace-sources-filters-panel/workspace-sources-filters-panel.component';
import { WorkspaceShellFacade } from '../../services/workspace-shell.facade';

const LIVE_SECTIONS: ReadonlySet<PortalRailSection> = new Set(['live', 'itv']);

/** What the sidebar reads of its column (by template ref, see below). */
type ContextPanel = Pick<
    WorkspaceContextPanelComponent,
    | 'focusTarget'
    | 'openManageCategories'
    | 'canManageXtreamCategories'
    | 'xtreamShownCategoryCount'
    | 'xtreamCategoryPills'
    | 'xtreamSelectedCategoryId'
    | 'onXtreamCategoryClicked'
    | 'showAllCategories'
>;

@Component({
    selector: 'app-workspace-shell-context-sidebar',
    imports: [
        MatIcon,
        ResizableDirective,
        TranslatePipe,
        WorkspaceCollectionContextPanelComponent,
        WorkspaceContextPanelComponent,
        WorkspaceSettingsContextPanelComponent,
        WorkspaceSourcesFiltersPanelComponent,
    ],
    templateUrl: './workspace-shell-context-sidebar.component.html',
    styleUrl: './workspace-shell-context-sidebar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellContextSidebarComponent {
    private readonly liveSidebarStateService = inject(
        LiveLayoutSidebarStateService
    );
    private readonly xtreamStore = inject(XtreamStore);
    // Root-provided; optional keeps standalone unit tests light. Only relevant
    // when the sidebar renders as the phone drawer — the close button that
    // calls this is CSS-hidden above the phone breakpoint.
    private readonly contextDrawer = inject(
        WorkspaceShellContextDrawerService,
        {
            optional: true,
        }
    );

    readonly variant = input.required<WorkspaceShellContextPanel>();
    readonly context = input<WorkspacePortalContext | null>(null);
    readonly section = input<PortalRailSection | null>(null);
    readonly hasPlaylists = input(true);
    /**
     * Films' showcase (T7a F3): the categories become the old Aurora's
     * column (films.md § 2.4), 260px by default, 180 to 640, with a width of
     * its own so the shared one of the other columns does not move.
     */
    readonly showcase = input(false);

    // Provided by the shell around this column; optional keeps a spec of the
    // column alone light.
    private readonly shell = inject(WorkspaceShellFacade, { optional: true });
    /**
     * T19 « Comptes »: the Sources filters only while the shell shows this
     * column. Folded under the account poster (or on « Playlists M3U »), the
     * column stays in the page, hidden and inert; a filters panel there would
     * double the one the Sources page sets beside its list.
     */
    readonly showsSourcesFilters = computed(
        () =>
            this.variant() === 'sources' &&
            this.hasPlaylists() &&
            (this.shell?.showContextPanel() ?? true)
    );

    readonly isLiveCategoryRoute = computed(() => {
        const section = this.section();
        return (
            this.variant() === 'category' &&
            section !== null &&
            LIVE_SECTIONS.has(section)
        );
    });
    /**
     * The old Aurora's column width (`catalog-categories-width`, 260px, 180
     * to 640), the one Films, Series and Direct share: beside a showcase,
     * and on Direct in every state — a channel playing, the list loading, an
     * account's notice — as the old one kept a single width (`xh:catWidth`,
     * direct.md:414-415; 1.5, 24 Nov 2026). Stalker's live TV and the other
     * routes keep IPTVnator's shared one. The least width stays IPTVnator's
     * 240 off the showcase, for its header's title and buttons: a width
     * dragged under it is only held at 240 there, not stored.
     */
    readonly oldColumnWidth = computed(
        () =>
            this.showcase() ||
            (this.variant() === 'category' && this.section() === 'live')
    );
    /**
     * The Xtream content gate replaces the live layout with an error view
     * while content cannot load, so no control to unfold the rail exists.
     */
    readonly isLiveContentBlocked = computed(
        () =>
            this.context()?.provider === 'xtreams' &&
            this.xtreamStore.isContentBlocked()
    );
    // The categories rail is the outermost panel, so it folds on the first
    // collapse level already (`categories-hidden`). The live layouts render
    // the way back (channels header or all-items header) in every state
    // except a blocked Xtream portal, which keeps the rail visible.
    readonly isContextPanelCollapsed = computed(
        () =>
            this.isLiveCategoryRoute() &&
            !this.isLiveContentBlocked() &&
            this.liveSidebarStateService.areCategoriesHiddenFor('portal')()
    );
    /**
     * A folded rail is only 0px wide; its search, sort and category buttons
     * would still take Tab stops and screen-reader focus. `inert` removes
     * them from both. Not while the panel renders as the open phone drawer,
     * whose stylesheet ignores the folded state.
     */
    readonly isContextPanelInert = computed(
        () => this.isContextPanelCollapsed() && !this.contextDrawer?.isOpen()
    );

    // By template ref, not class token, so a spec's stand-in panel is found
    // the same way the real one is.
    private readonly contextPanel = viewChild<ContextPanel>('contextPanel');
    private readonly catalogLayout = inject(CatalogShowcaseLayoutService);
    /** A phone held upright (`TOUCH_PHONE_MEDIA`), followed as it turns. */
    private readonly phone = touchPhone();
    private readonly routePanel = viewChild('routePanel', {
        read: ElementRef<HTMLElement>,
    });

    constructor() {
        // Unfolding the rail removes the control the user activated (the
        // layout's show-categories button or the floating restore handle),
        // so focus drops to <body>; the rail picks it up once rendered. This
        // watches the rail's ACTUAL fold state rather than the raw level:
        // on the live root the rail stays visible at `categories-hidden`,
        // and only `collapsed` ↔ visible is a real transition there. The
        // panel names its control; with none rendered (categories loading,
        // a failed load) the `tabindex="-1"` aside itself takes focus, so a
        // keyboard user always lands inside the rail.
        // Seeded on the first run: the required inputs are not readable in
        // the constructor yet.
        let wasCollapsed: boolean | null = null;
        effect(() => {
            const collapsed = this.isContextPanelCollapsed();
            const unfolded = wasCollapsed === true && !collapsed;
            wasCollapsed = collapsed;
            if (unfolded) {
                queueMicrotask(() =>
                    focusIfFocusLost(
                        this.contextPanel()?.focusTarget() ??
                            this.routePanel()?.nativeElement
                    )
                );
            }
        });

        // Films' toolbar (T7a F4, films.md § 2.2): its "Categories" opens
        // this column's "Manage categories", lent while the showcase shows.
        effect((onCleanup) => {
            const panel = this.showcase() ? this.contextPanel() : undefined;
            if (!panel) {
                return;
            }
            onCleanup(
                untracked(() =>
                    this.catalogLayout.lend('manageCategories', {
                        run: () => void panel.openManageCategories(),
                        enabled: panel.canManageXtreamCategories,
                        count: panel.xtreamShownCategoryCount,
                    })
                )
            );
        });

        // T-CATEGORIES-PASTILLES (Hugo, 7 Dec 2026 at 21:10, #2184): on a
        // phone held upright, Films' page heads its tools with this column's
        // categories as one row of pills, as its mock. Lent there only, and
        // taken back as the phone turns: the PC's page draws none.
        effect((onCleanup) => {
            const panel =
                this.showcase() && this.phone()
                    ? this.contextPanel()
                    : undefined;
            if (!panel) {
                return;
            }
            onCleanup(
                untracked(() =>
                    this.catalogLayout.lendCategories(this.categoryPills(panel))
                )
            );
        });
    }

    closeDrawer(): void {
        this.contextDrawer?.close();
    }

    /** The column's categories, as the pills of Films' page. */
    private categoryPills(panel: ContextPanel): CatalogShowcaseCategories {
        const chosenId = computed(() => {
            const id = panel.xtreamSelectedCategoryId();
            return id === null || id === undefined ? null : String(id);
        });
        return {
            items: panel.xtreamCategoryPills,
            chosenId,
            count: computed(() => panel.xtreamCategoryPills().length),
            choose: (id) => {
                if (id === null) {
                    panel.showAllCategories();
                } else if (id !== chosenId()) {
                    // Touching the chosen one in the column un-chooses it:
                    // its pill keeps it chosen instead.
                    panel.onXtreamCategoryClicked({ category_id: id });
                }
            },
            openList: () => this.contextDrawer?.open(),
        };
    }
}
