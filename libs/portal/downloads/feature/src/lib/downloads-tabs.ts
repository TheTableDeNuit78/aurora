import {
    computed,
    effect,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import type { ActivatedRoute, Router } from '@angular/router';
import { queryParamSignal } from '@iptvnator/portal/shared/util';

/** The page's two tabs (C205 b): « En cours » and « Sur le disque ». */
export type DownloadsTab = 'active' | 'disk';

/** How many items each tab lists, as the read lists say. */
export interface DownloadsTabContents {
    /** The downloads of « En cours »: running, then needing a look. */
    readonly active: number;
    readonly disk: number;
    /** The recordings « En cours » lists with its downloads. */
    readonly recordings: number;
}

/**
 * The tabs of « Téléchargements » (C205 b, Hugo, 29 Nov 2026), kept out of
 * the page so it does not grow past its size rule.
 *
 * `?view=active` or `?view=disk`: the tab chosen. The Library page is gone
 * (C215 a, 20:48: « je veux pas qu'on retombe sur l'écran bibliothèque »): its
 * old address, `?view=library`, opens « Sur le disque » and leaves the address.
 * Without `?view`, the tab is picked once, when the read list first holds
 * something: « En cours » while something is running or needs a look, else
 * « Sur le disque » — then it never moves by itself as downloads finish.
 *
 * Its signals and effects need an injection context: build it in a field.
 */
export class DownloadsTabs {
    private readonly viewParam: Signal<DownloadsTab | null>;
    private readonly firstTab = signal<DownloadsTab | null>(null);
    readonly tab: Signal<DownloadsTab>;
    readonly diskTab: Signal<boolean>;
    /** « En cours (N) »: its downloads and the recordings it lists. */
    readonly activeCount: Signal<number>;
    /** What « En cours » can list: the files on the disk are in their tab. */
    readonly hasActive: Signal<boolean>;

    constructor(
        private readonly route: ActivatedRoute,
        private readonly router: Router,
        contents: () => DownloadsTabContents,
        loaded: () => boolean
    ) {
        this.viewParam = queryParamSignal(route, 'view', (value) =>
            value === 'disk' || value === 'library'
                ? ('disk' as const)
                : value === 'active'
                  ? ('active' as const)
                  : null
        );
        const legacyLibraryView = queryParamSignal(
            route,
            'view',
            (value) => value === 'library'
        );
        this.tab = computed<DownloadsTab>(
            () => this.viewParam() ?? this.firstTab() ?? 'active'
        );
        this.diskTab = computed(() => this.tab() === 'disk');
        this.activeCount = computed(() => {
            const counts = contents();
            return counts.active + counts.recordings;
        });
        this.hasActive = computed(() => this.activeCount() > 0);
        // Picked once the list has been read and holds something (an empty
        // list says « En cours », and waits).
        effect(() => {
            if (this.firstTab() !== null || !loaded()) return;
            const counts = contents();
            if (counts.active + counts.disk === 0) return;
            this.firstTab.set(
                counts.active === 0 && counts.disk > 0 ? 'disk' : 'active'
            );
        });
        // The Library page's old address: « Sur le disque », and it goes.
        effect(() => {
            if (!legacyLibraryView()) return;
            untracked(() => this.choose('disk'));
        });
    }

    /** A tab clicked: kept in the address, so a reload or Back keeps it. */
    choose(tab: DownloadsTab): void {
        void this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { view: tab },
            queryParamsHandling: 'merge',
            replaceUrl: true,
        });
    }
}
