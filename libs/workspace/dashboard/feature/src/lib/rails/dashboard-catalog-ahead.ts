import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    Signal,
    signal,
    untracked,
} from '@angular/core';
import { MatIconRegistry } from '@angular/material/icon';
import {
    NavigationCancel,
    NavigationEnd,
    NavigationError,
    NavigationStart,
    Router,
} from '@angular/router';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { contentLanguageRevision } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { AURORA_ICON_NAMES } from '@iptvnator/ui/icons';
import {
    CatalogHeroAhead,
    playerOnThePage,
} from '../catalog-hero/catalog-hero-ahead';
import { XTREAM_CATALOG_CHANGED_EVENT } from './dashboard-recently-added-reload';

type IdleScheduler = (run: () => void, options: { timeout: number }) => number;

/** Idle at last: past it, the read is worth more than the wait. */
const IDLE_MS = 5000;
/** A page just opened has its own reads first. */
const PAGE_MS = 1000;
/** A film or a channel on it: its first image first. */
const PLAYER_MS = 10_000;
/** Read in one rest: a few milliseconds, too short for a click to wait. */
const ICONS_AT_ONCE = 12;

function idle(): Promise<void> {
    const request = (globalThis as { requestIdleCallback?: IdleScheduler })
        .requestIdleCallback;
    return new Promise((resolve) => {
        if (request) {
            request(() => resolve(), { timeout: IDLE_MS });
        } else {
            setTimeout(resolve, 0);
        }
    });
}

/**
 * The first visit of Films waited for its saved list to be read (about 200 ms
 * of 500, 22 Dec 2026). Once the home page has its own rows and nothing to
 * do, it reads Films', Séries' then Direct's of the account their tabs open,
 * one after the other: the database answers one read at a time. Direct's also
 * serve Films and Séries, which publish the channels before their own titles.
 * Then the drawing of each icon, which Angular Material reads from its text
 * the first time a page asks for it, and keeps: a page's own were read by its
 * click (5-FILMS-1ER-CLIC-ICONES-DU-MENU-LUES-UNE-A-UNE-F3). Then their
 * showcases (`CatalogHeroAhead`): last, so that nothing waits for TMDB nor
 * for an image.
 *
 * Born with the first home page, it outlives it
 * (5-PAGES-LUES-D-AVANCE-HORS-DE-L-ACCUEIL-F4): the catalog is updated every
 * hour he uses the app, wherever he is, and the lists read before are then no
 * longer the database's — the click would wait as before. A click stops it;
 * it goes on where it was left on the page opened, once that one has settled.
 * Asking again costs no read while the lists are still true
 * (`CatalogReadAhead`), so each page settled asks: what changed the database
 * without a word is made up for there.
 */
@Injectable({ providedIn: 'root' })
export class CatalogAhead {
    private readonly source = inject(XTREAM_DATA_SOURCE);
    private readonly context = inject(PlaylistContextFacade);
    private readonly showcase = inject(CatalogHeroAhead);
    private readonly icons = inject(MatIconRegistry);
    private iconsRead = 0;
    /** Whether the home page has its rows; null on any other page. */
    private readonly home = signal<Signal<boolean> | null>(null);
    private readonly navigating = signal(false);
    private readonly settled = signal(false);
    private readonly changes = signal(0);
    private readonly resting = computed(() => {
        const ready = this.home();
        return ready ? ready() && !this.navigating() : this.settled();
    });
    private readonly account = computed(() =>
        this.context.activeProvider() === 'xtreams'
            ? (this.context.activePlaylist()?._id ?? null)
            : null
    );
    /** An update that found nothing new says no more than its date. */
    private readonly updateDate = computed(
        () => this.context.activePlaylist()?.updateDate
    );
    private settling: ReturnType<typeof setTimeout> | undefined;
    private turn = 0;

    constructor() {
        const catalogChanged = (): void =>
            this.changes.update((count) => count + 1);
        window.addEventListener(XTREAM_CATALOG_CHANGED_EVENT, catalogChanged);
        const navigation = inject(Router).events.subscribe((event) => {
            if (event instanceof NavigationStart) {
                this.leave();
            } else if (
                event instanceof NavigationEnd ||
                event instanceof NavigationCancel ||
                event instanceof NavigationError
            ) {
                this.open();
            }
        });
        inject(DestroyRef).onDestroy(() => {
            clearTimeout(this.settling);
            navigation.unsubscribe();
            window.removeEventListener(
                XTREAM_CATALOG_CHANGED_EVENT,
                catalogChanged
            );
        });

        effect(() => {
            const account = this.account();
            const resting = this.resting();
            this.updateDate();
            this.changes();
            contentLanguageRevision();
            this.turn += 1;
            if (!resting || account === null) {
                return;
            }
            const turn = this.turn;
            // A failed read is the click's to make again.
            untracked(
                () => void this.read(account, turn).catch(() => undefined)
            );
        });
    }

    /** The home page is open: its own rows first, then at once. */
    onHome(ready: Signal<boolean>, destroyRef: DestroyRef): void {
        untracked(() => this.home.set(ready));
        destroyRef.onDestroy(() =>
            this.home.update((home) => (home === ready ? null : home))
        );
    }

    private leave(): void {
        clearTimeout(this.settling);
        this.navigating.set(true);
        this.settled.set(false);
    }

    private open(): void {
        clearTimeout(this.settling);
        this.navigating.set(false);
        const settle = (): void => this.settled.set(true);
        this.settling = setTimeout(() => {
            if (playerOnThePage(document)) {
                this.settling = setTimeout(settle, PLAYER_MS);
            } else {
                settle();
            }
        }, PAGE_MS);
    }

    private async read(account: string, turn: number): Promise<void> {
        const resting = (): boolean =>
            turn === this.turn && untracked(this.resting);
        for (const type of ['movie', 'series', 'live'] as const) {
            await idle();
            if (!resting()) {
                return;
            }
            await this.source.readAhead?.(account, type);
        }
        while (this.iconsRead < AURORA_ICON_NAMES.length) {
            await idle();
            if (!resting()) {
                return;
            }
            const from = this.iconsRead;
            this.iconsRead += ICONS_AT_ONCE;
            for (const name of AURORA_ICON_NAMES.slice(from, this.iconsRead)) {
                this.icons.getNamedSvgIcon(name).subscribe();
            }
        }
        for (const type of ['vod', 'series'] as const) {
            await idle();
            if (!resting()) {
                return;
            }
            await this.showcase.prepare(account, type, resting);
        }
    }
}

/** Called by the home page, in its injection context. */
export function injectCatalogReadAhead(ready: Signal<boolean>): void {
    // The PC's database alone reads ahead: the web keeps its lists in memory.
    // Never the mobile app, once it has that database too (4.73): his battery
    // and his data plan pay for each list, and Android closes first, behind
    // another app, the one that holds the most memory.
    if (
        phoneApp() ||
        !inject(XTREAM_DATA_SOURCE, { optional: true })?.readAhead
    ) {
        return;
    }
    inject(CatalogAhead).onHome(ready, inject(DestroyRef));
}
