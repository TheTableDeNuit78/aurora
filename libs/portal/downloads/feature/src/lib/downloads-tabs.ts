import {
    computed,
    effect,
    inject,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import type { ActivatedRoute, Router } from '@angular/router';
import {
    pcLibraryTitles,
    queryParamSignal,
} from '@iptvnator/portal/shared/util';
import { PcLibraryService } from '@iptvnator/services/pc-library';

/**
 * The page's tabs: « En cours » and « Sur le disque » (C205 b), then « Mes
 * fichiers », the films that were on his disks before Aurora.
 */
export type DownloadsTab = 'active' | 'disk' | 'files';

export interface DownloadsTabButton {
    readonly tab: DownloadsTab;
    readonly labelKey: string;
    /** `null`: not read yet, and no disk is woken up to know it. */
    readonly count: number | null;
}

/** How many items each tab lists, as the read lists say. */
export interface DownloadsTabContents {
    /** The downloads of « En cours »: running, then needing a look. */
    readonly active: number;
    readonly disk: number;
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
 * On its phone, which downloads nothing by itself, « Mes fichiers » is alone.
 *
 * Its signals and effects need an injection context: build it in a field.
 */
export class DownloadsTabs {
    private readonly viewParam: Signal<DownloadsTab | null>;
    private readonly firstTab = signal<DownloadsTab | null>(null);
    readonly tab: Signal<DownloadsTab>;
    readonly buttons: Signal<readonly DownloadsTabButton[]>;
    /** What « En cours » can list: the files on the disk are in their tab. */
    readonly hasActive: Signal<boolean>;

    constructor(
        private readonly route: ActivatedRoute,
        private readonly router: Router,
        contents: () => DownloadsTabContents,
        loaded: () => boolean,
        /** Whether this Aurora downloads: its phone does not. */
        downloads: () => boolean
    ) {
        const library = inject(PcLibraryService);
        this.viewParam = queryParamSignal(route, 'view', (value) =>
            value === 'disk' || value === 'library'
                ? ('disk' as const)
                : value === 'active' || value === 'files'
                  ? value
                  : null
        );
        const legacyLibraryView = queryParamSignal(
            route,
            'view',
            (value) => value === 'library'
        );
        this.tab = computed<DownloadsTab>(() => {
            const asked = this.viewParam();
            if (library.available()) {
                if (asked === 'files' || !downloads()) return 'files';
            } else if (asked === 'files') return this.firstTab() ?? 'active';
            return asked ?? this.firstTab() ?? 'active';
        });
        const filesCount = computed(() => {
            const known = library.contents();
            if (!known) return null;
            const { films, series } = pcLibraryTitles(known.files);
            return films.length + series.length;
        });
        this.buttons = computed(() => {
            const buttons: DownloadsTabButton[] = [];
            if (downloads()) {
                const { active, disk } = contents();
                buttons.push(
                    {
                        count: active,
                        labelKey: 'DOWNLOADS.TABS.ACTIVE',
                        tab: 'active',
                    },
                    {
                        count: disk,
                        labelKey: 'DOWNLOADS.TABS.DISK',
                        tab: 'disk',
                    }
                );
            }
            if (library.available()) {
                buttons.push({
                    count: filesCount(),
                    labelKey: 'DOWNLOADS.TABS.FILES',
                    tab: 'files',
                });
            }
            return buttons;
        });
        this.hasActive = computed(() => contents().active > 0);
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

    /** ← and →: from one tab to the one beside it, round again at the end. */
    move(event: Event, step: 1 | -1): void {
        const buttons = this.buttons();
        const at = buttons.findIndex(({ tab }) => tab === this.tab());
        const to = (at + step + buttons.length) % buttons.length;
        this.choose(buttons[to].tab);
        const list = (event.currentTarget as HTMLElement).parentElement;
        list?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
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
