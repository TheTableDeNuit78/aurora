import {
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    input,
    output,
    viewChild,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import {
    WorkspaceBackTarget,
    WorkspaceHeaderAction,
    WorkspacePhoneBarAction,
} from '@iptvnator/portal/shared/util';
import { WorkspaceHeaderSidebarToggle } from '../../services/helpers/workspace-shell-constants';
import { touchPhone } from '../../services/helpers/touch-phone';
import { LayoutSlideDirective } from '../../layout-slide.directive';

@Component({
    selector: 'app-workspace-shell-header',
    imports: [
        LayoutSlideDirective,
        MatIcon,
        MatIconButton,
        MatTooltip,
        TranslatePipe,
    ],
    templateUrl: './workspace-shell-header.component.html',
    styleUrl: './workspace-shell-header.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellHeaderComponent {
    private readonly searchInput =
        viewChild<ElementRef<HTMLInputElement>>('searchInput');
    // read: ElementRef because mat-icon-button is a component, so a bare
    // template-ref query would resolve to the MatIconButton instance.
    private readonly contextDrawerToggle = viewChild('contextDrawerToggle', {
        read: ElementRef<HTMLButtonElement>,
    });

    /** The page's Back or the history fallback; null when there is neither. */
    readonly backTarget = input<WorkspaceBackTarget | null>(null);
    readonly searchQuery = input('');
    readonly canUseSearch = input(false);
    readonly searchPlaceholder = input('');
    readonly searchScopeLabel = input('');
    readonly searchStatusLabel = input('');
    readonly canClearCategoryScope = input(false);
    readonly headerShortcut = input<WorkspaceHeaderAction | null>(null);
    readonly headerSidebarToggle = input<WorkspaceHeaderSidebarToggle | null>(
        null
    );
    readonly hasNoPlaylists = input(false);
    /**
     * When true the live page's buttons are hidden — those controls scope to a
     * playlist, but Settings is a global page, so leaving them visible
     * implies (falsely) that switching the playlist changes which
     * settings you're editing. Driven from the shell facade's existing
     * isSettingsRoute computed.
     */
    readonly isSettingsRoute = input(false);
    /**
     * True on the Search page, whose own large field takes the query (Idée 3
     * « Avant même de taper », `notes/maquettes-validees/recherche.html`):
     * the bar's magnifier would only show the same text a second time. The
     * field shares the bar's query, debounce and `?q=` through
     * `CATALOG_LIST_SEARCH`.
     */
    readonly searchOwnedByPage = input(false);
    /**
     * A phone's titled screen (T-ENTETE, 2nd step, #2170): Back, then the
     * screen's name, and nothing else — the mock-ups draw neither the
     * magnifier nor the drawer toggle there (the shell drops the latter).
     */
    readonly phoneTitle = input<string | null>(null);
    /** That screen's own button at the bar's right (« Tout vider »). */
    readonly phoneAction = input<WorkspacePhoneBarAction | null>(null);
    /**
     * Enter in the field opens a search page — the account's (an Xtream
     * account's home, Films, Séries, Direct, a title). On a phone held
     * upright the magnifier then opens it at once (3R-TEL-LOUPE-DROITE).
     */
    readonly searchOpensPage = input(false);
    /**
     * The search page on a phone held upright: it has no field of its own and
     * takes its query from this one, so the field lies open across the bar
     * there, its palette button inside.
     */
    readonly phoneSearchScreen = input(false);
    /**
     * Phone-width (≤640px) drawer toggle for the context panel. The button
     * itself is hidden by CSS above the phone breakpoint, so these inputs
     * only matter on small viewports: `showContextDrawerToggle` reflects
     * whether the current route has panel content to show, and
     * `isContextDrawerOpen` feeds aria-expanded.
     */
    readonly showContextDrawerToggle = input(false);
    readonly isContextDrawerOpen = input(false);
    /**
     * Variant-aware labels: the drawer holds categories on portal routes,
     * type filters on sources/collection routes, and section navigation on
     * the settings route — a fixed "Categories & filters" label would
     * misdescribe two of the three.
     */
    readonly contextDrawerToggleAriaKey = input(
        'WORKSPACE.SHELL.CONTEXT_DRAWER_CATEGORIES_TOGGLE'
    );
    readonly contextDrawerTooltipKey = input(
        'WORKSPACE.SHELL.CONTEXT_DRAWER_CATEGORIES_TOOLTIP'
    );

    /** A phone held upright, followed when it turns (`TOUCH_PHONE_MEDIA`). */
    private readonly phone = touchPhone();

    /**
     * The bar's search: not on a titled screen (its mock-up draws none),
     * nor where the page owns the query; Settings search needs no playlist.
     */
    readonly showSearch = computed(
        () =>
            (!this.hasNoPlaylists() || this.isSettingsRoute()) &&
            !this.searchOwnedByPage() &&
            !this.phoneTitle()
    );
    /**
     * The phone's mock-ups (`accueil.html:23-27`): the magnifier is a round
     * of the bar, before ☆ and ⚙, and opens the search page — the field
     * would only lead there.
     */
    readonly searchPageLoupe = computed(
        () => this.showSearch() && this.phone() && this.searchOpensPage()
    );

    private readonly backPhoneSlot = computed(() => {
        const back = this.backTarget();
        return back ? (back.phoneDrawerToggle ?? 'replace') : null;
    });
    /** The drawer toggle renders unless Back takes its phone slot. */
    readonly showDrawerToggle = computed(
        () =>
            this.showContextDrawerToggle() && this.backPhoneSlot() !== 'replace'
    );
    /** At phone width, Back hides behind a shown drawer toggle. */
    readonly backYieldsToDrawerToggle = computed(
        () => this.showDrawerToggle() && this.backPhoneSlot() === 'yield'
    );
    /**
     * The leading navigation: when Back or the drawer toggle appears or
     * leaves, the controls after it slide instead of jumping.
     */
    readonly leadingNavigationKey = computed(
        () =>
            `${this.backTarget() !== null}|${this.showDrawerToggle()}|${this.backYieldsToDrawerToggle()}`
    );
    /** Everything else that moves the controls; recorded, not slid. */
    readonly controlsLayoutKey = computed(
        () =>
            `${this.isSettingsRoute()}|${this.hasNoPlaylists()}|${this.searchOwnedByPage()}|${this.searchPageLoupe()}|${this.headerSidebarToggle() !== null}|${this.headerShortcut() !== null}`
    );

    readonly backRequested = output<void>();
    readonly searchChanged = output<string>();
    readonly searchSubmitted = output<string>();
    /** The phone's magnifier: open the page Enter would open, no term. */
    readonly searchPageRequested = output<void>();
    readonly commandPaletteRequested = output<void>();
    readonly headerShortcutRequested = output<void>();
    readonly headerSidebarToggleRequested = output<void>();
    readonly contextDrawerToggleRequested = output<void>();
    readonly clearCategoryScopeRequested = output<void>();

    onClearCategoryScope(event: MouseEvent): void {
        event.preventDefault();
        event.stopPropagation();
        this.clearCategoryScopeRequested.emit();
        this.searchInput()?.nativeElement.focus();
    }

    focusSearchInput(options: { select?: boolean } = {}): void {
        const inputElement = this.searchInput()?.nativeElement;
        if (!inputElement || inputElement.disabled) {
            return;
        }

        inputElement.focus();
        if (options.select) {
            inputElement.select();
        }
    }

    containsSearchInput(target: EventTarget | null): boolean {
        const inputElement = this.searchInput()?.nativeElement;
        return !!inputElement && target === inputElement;
    }

    onSearchInput(event: Event): void {
        const target = event.target as HTMLInputElement | null;
        this.searchChanged.emit(target?.value ?? '');
    }

    onSearchEnter(event: Event): void {
        const target = event.target as HTMLInputElement | null;
        this.searchSubmitted.emit(target?.value ?? this.searchQuery());
    }

    /**
     * The tooltip advertises Escape for Back. The page only handles it with
     * focus inside the page, so the button keeps that promise itself.
     */
    onBackEscape(event: Event): void {
        const keyboard = event as KeyboardEvent;
        if (
            !this.backTarget()?.escapeShortcut() ||
            keyboard.defaultPrevented ||
            keyboard.repeat ||
            keyboard.altKey ||
            keyboard.ctrlKey ||
            keyboard.metaKey ||
            keyboard.shiftKey
        ) {
            return;
        }
        keyboard.preventDefault();
        this.backRequested.emit();
    }

    onCommandPaletteRequested(): void {
        this.commandPaletteRequested.emit();
    }

    onSearchPageRequested(): void {
        this.searchPageRequested.emit();
    }

    onHeaderShortcutRequested(): void {
        this.headerShortcutRequested.emit();
    }

    onHeaderSidebarToggleRequested(): void {
        this.headerSidebarToggleRequested.emit();
    }

    onContextDrawerToggleRequested(): void {
        this.contextDrawerToggleRequested.emit();
    }

    /**
     * Returns focus to the drawer toggle after the drawer closes. Reports
     * whether the toggle actually received focus — after a navigation to a
     * route without a context panel the toggle is gone (and above the phone
     * breakpoint it is display: none, where focus() silently does nothing),
     * and the caller then needs a fallback target.
     */
    focusContextDrawerToggle(): boolean {
        const toggle = this.contextDrawerToggle()?.nativeElement;
        if (!toggle) {
            return false;
        }

        toggle.focus();
        return document.activeElement === toggle;
    }
}
