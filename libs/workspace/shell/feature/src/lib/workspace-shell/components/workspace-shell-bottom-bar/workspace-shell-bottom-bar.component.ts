import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import type {
    WorkspaceBarTab,
    WorkspaceBarTabKey,
} from '../../services/helpers/workspace-bar-tabs';
import { touchPhone } from '../../services/helpers/touch-phone';

/** The bottom bar's screens, in the phone mockup's order. */
export const BOTTOM_TAB_KEYS: readonly WorkspaceBarTabKey[] = [
    'home',
    'live',
    'movies',
    'series',
];

/**
 * The phone's bottom bar (the phone mockup, M0): Accueil, Direct, Films and
 * Séries at the thumb, each an icon in a pill and its name under it (Hugo,
 * 1 Dec 2026, #1622: « j'ai pas un onglet film ou série sur mon
 * téléphone »). Nothing off a phone held upright (`touchPhone()`): the top
 * bar keeps them there.
 */
@Component({
    selector: 'app-workspace-shell-bottom-bar',
    imports: [TranslatePipe],
    templateUrl: './workspace-shell-bottom-bar.component.html',
    styleUrl: './workspace-shell-bottom-bar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellBottomBarComponent {
    readonly tabs = input<WorkspaceBarTab[]>([]);
    readonly activeTab = input<WorkspaceBarTabKey | null>(null);
    /** The tab just touched, its page on the way: lit at once. */
    readonly openingTab = input<WorkspaceBarTabKey | null>(null);
    readonly litTab = computed(() => this.openingTab() ?? this.activeTab());
    readonly tabSelected = output<WorkspaceBarTabKey>();

    readonly phone = touchPhone();
    /** Those of the account, in the mockup's order (M3U: Accueil, Direct). */
    readonly bottomTabs = computed(() => {
        const tabs = this.tabs();
        const shown: WorkspaceBarTab[] = [];
        for (const key of BOTTOM_TAB_KEYS) {
            const tab = tabs.find((candidate) => candidate.key === key);
            if (tab) {
                shown.push(tab);
            }
        }
        return shown;
    });

    private readonly router = inject(Router);

    /** No link for a greyed tab (no account yet), as in the top bar. */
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
     * A plain tap opens the screen through the shell, as the top bar's tab
     * does; a modified or middle click keeps the browser's own behaviour.
     */
    onTabClick(tab: WorkspaceBarTab, event: MouseEvent): void {
        if (tab.disabled === true) {
            event.preventDefault();
            return;
        }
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
        this.tabSelected.emit(tab.key);
    }
}
