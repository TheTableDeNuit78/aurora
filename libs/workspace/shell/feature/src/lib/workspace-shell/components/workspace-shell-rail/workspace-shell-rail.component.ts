import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { toSignal } from '@angular/core/rxjs-interop';
import {
    NavigationEnd,
    Router,
    RouterLink,
    RouterLinkActive,
} from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { filter } from 'rxjs';
import { PortalRailLink } from '@iptvnator/portal/shared/util';
import {
    type ServerConnectionState,
    ServerStorageStatusService,
} from '@iptvnator/services';
import {
    isRailLinkActive,
    railLinkKey,
    resolveRailIcon,
} from '../workspace-shell-rail-links/workspace-shell-rail-links.component';
import type {
    WorkspaceBarTab,
    WorkspaceBarTabKey,
} from '../../services/helpers/workspace-bar-tabs';

/**
 * The single top bar of the old Aurora (Hugo, 17 Nov 2026 at 13:46 and
 * 14:09: "you remove IPTVnator's things at the top […] you put my old
 * project's, with the app's name, Accueil…"): the name, the twelve screens
 * while they fit, the header projected after them (search, the live page's
 * buttons, Back), then "More" and Settings. `notes/ecrans-ancien/barre.md`.
 */
@Component({
    selector: 'app-workspace-shell-rail',
    imports: [MatIcon, MatTooltip, RouterLink, RouterLinkActive, TranslatePipe],
    templateUrl: './workspace-shell-rail.component.html',
    styleUrl: './workspace-shell-rail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellRailComponent {
    readonly isMacOS = input(false);
    /** The page scrolls under the bar (the home page): its blur shows. */
    readonly overContent = input(false);
    /** The showcase is under the bar: no background, white names. */
    readonly overShowcase = input(false);
    readonly tabs = input<WorkspaceBarTab[]>([]);
    readonly activeTab = input<WorkspaceBarTabKey | null>(null);
    /** The account's pages without a tab, listed under "More". */
    readonly moreLinks = input<PortalRailLink[]>([]);
    readonly downloadsCount = input(0);
    readonly isSettingsRoute = input(false);

    readonly tabSelected = output<WorkspaceBarTabKey>();
    readonly shortcutsRequested = output<void>();

    /** Self-hosted server storage: hidden while `inactive`. */
    readonly serverState = inject(ServerStorageStatusService).state;
    readonly serverIcon = computed(() => SERVER_ICONS[this.serverState()]);
    readonly serverLabelKey = computed(
        () => SERVER_LABEL_KEYS[this.serverState()]
    );

    private readonly router = inject(Router);
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly navigationTick = toSignal(
        this.router.events.pipe(
            filter((event) => event instanceof NavigationEnd)
        )
    );

    /**
     * The tabs the bar cannot fit at the current width ("priority+", the old
     * Aurora bar): the browser reports them, nothing measures widths, so
     * nothing has to be redone when the font loads or the window is split.
     */
    readonly overflowKeys = signal<ReadonlySet<string>>(new Set());
    readonly overflowTabs = computed(() => {
        const keys = this.overflowKeys();
        return keys.size === 0
            ? []
            : this.tabs().filter((tab) => keys.has(tab.key));
    });
    /** Downloads went under "More": its count follows it onto the button. */
    readonly moreDownloadsCount = computed(() =>
        this.overflowKeys().has('downloads') ? this.downloadsCount() : 0
    );
    /** The open screen sits under "More": the button shows it as open. */
    readonly moreHasActive = computed(() => {
        this.navigationTick();
        const active = this.activeTab();
        if (active && this.overflowKeys().has(active)) {
            return true;
        }
        return this.moreLinks().some((link) =>
            isRailLinkActive(this.router, link, null)
        );
    });
    /**
     * The "More" panel is open. Its button's tooltip stays off meanwhile:
     * shown below the button it covered the panel's first line, and a
     * visible Material tooltip consumes Escape (preventDefault) to hide
     * itself, so the native popover never got the key — Escape had to be
     * pressed twice (web e2e `@barre`, 17 Nov 2026).
     */
    readonly moreOpen = signal(false);
    readonly railLinkKey = railLinkKey;
    readonly resolveIcon = resolveRailIcon;

    private readonly scroller =
        viewChild.required<ElementRef<HTMLElement>>('scroller');
    private readonly morePanel =
        viewChild.required<ElementRef<HTMLElement>>('morePanel');

    constructor() {
        const destroyRef = inject(DestroyRef);

        let observer: IntersectionObserver | undefined;
        destroyRef.onDestroy(() => observer?.disconnect());
        afterRenderEffect(() => {
            // Re-observe whenever the rendered tabs change.
            this.tabs();
            const root = this.scroller().nativeElement;
            observer?.disconnect();
            if (typeof IntersectionObserver === 'undefined') {
                return;
            }
            // Every observed tab reports once on observe, so the state is
            // rebuilt from scratch for the new set of tabs.
            const fits = new Map<string, boolean>();
            observer = new IntersectionObserver(
                (entries) => {
                    for (const entry of entries) {
                        const key = (entry.target as HTMLElement).dataset[
                            'railKey'
                        ];
                        if (key) {
                            fits.set(key, entry.intersectionRatio >= 0.99);
                        }
                    }
                    this.setOverflow(
                        [...fits].filter(([, fit]) => !fit).map(([key]) => key)
                    );
                },
                { root, threshold: [0.99, 1] }
            );
            root.querySelectorAll<HTMLElement>('[data-rail-key]').forEach(
                (tab) => observer?.observe(tab)
            );
        });
    }

    hrefOf(tab: WorkspaceBarTab): string {
        return this.router.serializeUrl(
            this.router.createUrlTree([...tab.path], {
                queryParams: tab.queryParams,
            })
        );
    }

    /**
     * A plain click opens the tab's screen through the shell (the guide and
     * the Sources filters need more than a navigation); a modified or middle
     * click keeps the browser's own behaviour on the link.
     */
    onTabClick(tab: WorkspaceBarTab, event: MouseEvent): void {
        if (
            event.button !== 0 ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.altKey
        ) {
            return;
        }
        event.preventDefault();
        this.closeMore();
        this.tabSelected.emit(tab.key);
    }

    /**
     * The focus is back on "More" before the keyboard list opens: the dialog
     * gives the focus back, when it closes, to what held it when it opened.
     */
    onShortcuts(): void {
        this.closeMore();
        this.shortcutsRequested.emit();
    }

    /**
     * Closes "More" from one of its entries (a screen, a page, the keyboard
     * list). The focus then sat in a hidden panel and fell on the body (seen
     * in the exe by the 5, 29 Nov 2026 at 09:16,
     * `notes/fenetre-5-cases/s2/c196.txt`): it goes back to the "More"
     * button, as the native panel does on Escape, and Tab carries on there.
     */
    closeMore(): void {
        const panel = this.morePanel().nativeElement as HTMLElement & {
            hidePopover?: () => void;
        };
        try {
            panel.hidePopover?.();
        } catch {
            // Already closed.
        }
        this.returnLostFocusToMore(panel);
        this.moreOpen.set(false);
    }

    /** The native popover's `toggle` event: open, or closed by any means. */
    onMoreToggle(event: Event): void {
        this.moreOpen.set(
            (event as Event & { newState?: string }).newState === 'open'
        );
    }

    /**
     * Never steals the focus: only a focus that is lost (nothing, the body)
     * or left inside the closed panel moves; one the opening page or a click
     * elsewhere already took stays where it is. The button is the panel's
     * own invoker (`popovertarget`), found in this bar.
     */
    private returnLostFocusToMore(panel: HTMLElement): void {
        const doc = panel.ownerDocument;
        const active = doc.activeElement;
        if (active && active !== doc.body && !panel.contains(active)) {
            return;
        }
        this.host.nativeElement
            .querySelector<HTMLElement>(`[popovertarget="${panel.id}"]`)
            ?.focus({ preventScroll: true });
    }

    private setOverflow(keys: string[]): void {
        const current = this.overflowKeys();
        if (
            keys.length === current.size &&
            keys.every((key) => current.has(key))
        ) {
            return;
        }
        this.overflowKeys.set(new Set(keys));
    }
}

const SERVER_ICONS: Record<ServerConnectionState, string> = {
    inactive: 'dns',
    online: 'dns',
    offline: 'cloud_off',
    unauthorized: 'lock',
};

const SERVER_LABEL_KEYS: Record<ServerConnectionState, string> = {
    inactive: 'SERVER_STORAGE.STATUS_ONLINE',
    online: 'SERVER_STORAGE.STATUS_ONLINE',
    offline: 'SERVER_STORAGE.STATUS_OFFLINE',
    unauthorized: 'SERVER_STORAGE.STATUS_UNAUTHORIZED',
};
