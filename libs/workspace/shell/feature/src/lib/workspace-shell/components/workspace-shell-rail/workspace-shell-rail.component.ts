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
import { NgTemplateOutlet } from '@angular/common';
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
import { BACKUP_STOPPED } from '@iptvnator/workspace/shell/util';
import {
    isRailLinkActive,
    railLinkKey,
    resolveRailIcon,
} from '../workspace-shell-rail-links/workspace-shell-rail-links.util';
import type {
    WorkspaceBarTab,
    WorkspaceBarTabKey,
} from '../../services/helpers/workspace-bar-tabs';
import { touchPhone } from '../../services/helpers/touch-phone';
import { BOTTOM_TAB_KEYS } from '../workspace-shell-bottom-bar/workspace-shell-bottom-bar.component';
import { moveMoreFocus } from './rail-more-keys';
import { RailTabAheadDirective } from './rail-tab-ahead.directive';

/**
 * The screens behind the star of a phone held upright (M1, the phone's
 * mock-up): the star opens Favoris, its page switches to Historique.
 */
export const STAR_TAB_KEYS: readonly WorkspaceBarTabKey[] = [
    'favorites',
    'history',
];

/** A click that opens here: Ctrl, Shift… keep the browser's own meaning. */
function isPlainLeftButton(event: MouseEvent): boolean {
    return (
        event.button === 0 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.altKey
    );
}

/**
 * The single top bar of the old Aurora (Hugo, 17 Nov 2026 at 13:46 and
 * 14:09: "you remove IPTVnator's things at the top […] you put my old
 * project's, with the app's name, Accueil…"): the name, the twelve screens
 * while they fit, the header projected after them (search, the live page's
 * buttons, Back), then "More" and Settings. `notes/ecrans-ancien/barre.md`.
 */
@Component({
    selector: 'app-workspace-shell-rail',
    imports: [
        MatIcon,
        MatTooltip,
        NgTemplateOutlet,
        RailTabAheadDirective,
        RouterLink,
        RouterLinkActive,
        TranslatePipe,
    ],
    templateUrl: './workspace-shell-rail.component.html',
    styleUrl: './workspace-shell-rail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '[class.back-band]': 'backBand()',
        '[class.back-band--clear]': 'backBand() && overShowcase()',
    },
})
export class WorkspaceShellRailComponent {
    /** The page scrolls under the bar (the home page): its blur shows. */
    readonly overContent = input(false);
    /** The showcase is under the bar: no background, white names. */
    readonly overShowcase = input(false);
    readonly tabs = input<WorkspaceBarTab[]>([]);
    readonly activeTab = input<WorkspaceBarTabKey | null>(null);
    /** The tab just clicked, its page on the way (`WorkspaceBarService`). */
    readonly openingTab = input<WorkspaceBarTabKey | null>(null);
    /** The one tab lit: the one clicked, then the open screen's. */
    readonly litTab = computed(() => this.openingTab() ?? this.activeTab());
    /** The account's pages without a tab, listed under "More". */
    readonly moreLinks = input<PortalRailLink[]>([]);
    readonly downloadsCount = input(0);
    readonly isSettingsRoute = input(false);
    /** The page has its own Back (the header draws it). */
    readonly hasPageBack = input(false);
    /**
     * A phone's titled screen (« ‹ Favoris », T-ENTETE 2nd step, #2170):
     * the mock-ups draw Back and the name alone, so « ⋯ », the server's
     * round and the cog leave the bar there (the bottom bar's screens keep
     * them).
     */
    readonly pageTitled = input(false);
    /**
     * Idea 166: the Firebase backup no longer runs. The cog wears a dot, says
     * it, and opens the Backup page, until the backup runs again.
     */
    protected readonly backupStopped = inject(BACKUP_STOPPED);

    /**
     * A phone held upright: Accueil, Direct, Films and Séries are in the
     * bottom bar there (M0), Favoris and Historique behind the star and
     * Comptes in Réglages (M1): none is written here.
     */
    protected readonly phone = touchPhone();
    /**
     * The phone's mock-ups draw a child page's head as Back, then the
     * rounds (Hugo, 7 Dec 2026 at 19:53, #2170): « Aurora » and the star
     * leave Back the left end.
     */
    readonly phoneChildPage = computed(
        () => this.phone() && this.hasPageBack()
    );
    /**
     * 3R-LECTEUR-RETOUR-COUVRE-TITRE-DEFILE-F4 (seen by the 4 on 12 Dec 2026
     * at 23:46: a playing film's page scrolled a few pixels, « Retour »
     * covered « En lecture » and the title): a page that runs under the bar
     * (C263 a) runs under the band where Back hangs too, and that band had
     * no background — the text showed beside and under the pill. The band
     * takes the bar's (`:host(.back-band)::after`), in the bar's states:
     * clear while the image is under the bar (`back-band--clear`). On a
     * phone, Back sits in the bar's own line: no band.
     */
    readonly backBand = computed(
        () => this.overContent() && this.hasPageBack() && !this.phone()
    );
    /**
     * No « ⋯ » with nothing under it: before an account, once every screen
     * fits (the keyboard list, always there, left it:
     * 3R-ENLEVER-RACCOURCIS-ET-TOUCHES-F4). On a phone held upright, only
     * while it holds an account's own pages or a screen the bar cannot fit:
     * « Playlists M3U » is a filter of Comptes, which Réglages leads to (M1)
     * — the mock-ups draw no « ⋯ » (#2170).
     */
    readonly moreHidden = computed(() => {
        if (this.phone() && this.pageTitled()) {
            return true;
        }
        const tabs = this.phone() ? this.overflowTabs() : this.panelTabs();
        return tabs.length === 0 && this.moreLinks().length === 0;
    });
    /** The screens written in the bar's frame, which can go under "More". */
    readonly barTabs = computed(() => {
        const phone = this.phone();
        return this.tabs().filter(
            (tab) =>
                tab.moreOnly !== true &&
                tab.key !== PINNED_TAB_KEY &&
                !(
                    phone &&
                    (BOTTOM_TAB_KEYS.includes(tab.key) ||
                        STAR_TAB_KEYS.includes(tab.key))
                )
        );
    });
    /**
     * « Comptes », written after the frame, never under "More" whatever the
     * width (Hugo, 3 Dec 2026 at 11:47: « "Comptes" toujours visible »). On
     * a phone held upright, Réglages leads to it instead (M1).
     */
    readonly pinnedTab = computed(() =>
        this.phone()
            ? null
            : (this.tabs().find(
                  (tab) => tab.key === PINNED_TAB_KEY && tab.moreOnly !== true
              ) ?? null)
    );
    /**
     * The star's screen, Favoris (its path from the tab, never written
     * here); none while it is greyed (no account yet): the star would lead
     * nowhere. The template draws it on a phone held upright only.
     */
    readonly starTab = computed(
        () =>
            this.tabs().find(
                (tab) => tab.key === 'favorites' && tab.disabled !== true
            ) ?? null
    );
    /** Favoris or Historique is open. */
    readonly starActive = computed(() => {
        const active = this.activeTab();
        return active !== null && STAR_TAB_KEYS.includes(active);
    });
    /** The star is lit: one of them is open, or just clicked. */
    readonly starLit = computed(() => {
        const lit = this.litTab();
        return lit !== null && STAR_TAB_KEYS.includes(lit);
    });
    /** Its id, which the bar's nav owns (`aria-owns`). */
    readonly pinnedTabId = 'rail-pinned-tab';
    /** The screens "More" always lists (« Playlists M3U »). */
    readonly moreTabs = computed(() =>
        this.tabs().filter((tab) => tab.moreOnly === true)
    );

    readonly tabSelected = output<WorkspaceBarTabKey>();
    /** The mouse goes down on a tab, its click on the way. */
    readonly tabPressed = output<WorkspaceBarTabKey>();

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
            : this.barTabs().filter((tab) => keys.has(tab.key));
    });
    /** The panel's screens: those the bar cannot fit, then its own. */
    readonly panelTabs = computed(() =>
        this.overflowTabs().concat(this.moreTabs())
    );
    /** Downloads went under "More": its count follows it onto the button. */
    readonly moreDownloadsCount = computed(() =>
        this.overflowKeys().has('downloads') ? this.downloadsCount() : 0
    );
    /** The open screen sits under "More": the button shows it as open. */
    readonly moreHasActive = computed(() => {
        this.navigationTick();
        const lit = this.litTab();
        if (
            lit &&
            (this.overflowKeys().has(lit) ||
                this.moreTabs().some((tab) => tab.key === lit))
        ) {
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
            // Re-observe whenever the frame's tabs change. Only the frame is
            // watched: « Comptes » sits after it and never goes under "More".
            this.barTabs();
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
                        if (key && key !== PINNED_TAB_KEY) {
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

        // Escape closes « ⋯ » before anything else hears it (the window,
        // capture phase). Under load the key came before the panel's
        // `toggle` turned its button's tooltip off: the tooltip, still
        // shown, ate it (preventDefault) and the panel stayed open
        // (3R-E2E-BARRE-ECHAP-CHARGE, 4 Dec 2026).
        const view = this.host.nativeElement.ownerDocument.defaultView;
        const onKeydown = (event: KeyboardEvent) => this.onEscape(event);
        view?.addEventListener('keydown', onKeydown, true);
        destroyRef.onDestroy(() =>
            view?.removeEventListener('keydown', onKeydown, true)
        );
    }

    /** No link for a greyed tab (no account yet). */
    hrefOf(tab: WorkspaceBarTab): string | null {
        if (tab.disabled === true) {
            return null;
        }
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
        if (tab.disabled === true) {
            event.preventDefault();
            return;
        }
        if (!isPlainLeftButton(event)) {
            return;
        }
        event.preventDefault();
        this.closeMore();
        this.tabSelected.emit(tab.key);
    }

    /** The mouse only: a finger going down may be the start of a scroll. */
    onTabPress(tab: WorkspaceBarTab, event: PointerEvent): void {
        if (
            tab.disabled !== true &&
            event.pointerType === 'mouse' &&
            isPlainLeftButton(event)
        ) {
            this.tabPressed.emit(tab.key);
        }
    }

    /**
     * Closes "More" from one of its entries (a screen, a page). The focus
     * then sat in a hidden panel and fell on the body (seen in the exe by the
     * 5, 29 Nov 2026 at 09:16,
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
     * ↓ ↑ Home End in an open « ⋯ » (4-23, `rail-more-keys.ts`): from its
     * button to its first entry, then from one entry to another. A closed
     * « ⋯ » leaves every key alone.
     */
    onMoreKeydown(event: KeyboardEvent): void {
        const panel = this.morePanel().nativeElement;
        if (
            this.isMoreOpen(panel) &&
            moveMoreFocus(event, this.moreButton(panel), panel)
        ) {
            event.preventDefault();
        }
    }

    /** A plain Escape on an open « ⋯ » closes it, as the native panel does. */
    private onEscape(event: KeyboardEvent): void {
        if (
            event.key !== 'Escape' ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey
        ) {
            return;
        }
        const panel =
            this.host.nativeElement.querySelector<HTMLElement>(
                '.rail-more-panel'
            );
        if (panel && this.isMoreOpen(panel)) {
            this.closeMore();
        }
    }

    /**
     * The browser's own state — the `toggle` may not have come yet —, or the
     * last `toggle` where popovers are unknown (jsdom).
     */
    private isMoreOpen(panel: HTMLElement): boolean {
        return panel.matches(':popover-open') || this.moreOpen();
    }

    /** The panel's own invoker (`popovertarget`), found in this bar. */
    private moreButton(panel: HTMLElement): HTMLElement | null {
        return this.host.nativeElement.querySelector<HTMLElement>(
            `[popovertarget="${panel.id}"]`
        );
    }

    /**
     * Never steals the focus: only a focus that is lost (nothing, the body)
     * or left inside the closed panel moves; one the opening page or a click
     * elsewhere already took stays where it is.
     */
    private returnLostFocusToMore(panel: HTMLElement): void {
        const doc = panel.ownerDocument;
        const active = doc.activeElement;
        if (active && active !== doc.body && !panel.contains(active)) {
            return;
        }
        this.moreButton(panel)?.focus({ preventScroll: true });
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

/** The tab the bar always shows, after its frame. */
const PINNED_TAB_KEY: WorkspaceBarTabKey = 'accounts';
