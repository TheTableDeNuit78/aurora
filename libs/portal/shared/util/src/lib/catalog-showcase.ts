import {
    computed,
    Injectable,
    InjectionToken,
    Signal,
    signal,
    Type,
    untracked,
} from '@angular/core';
import { SHEET_BAR_BAND, SHEET_UNDER_BAR_MEDIA } from './sheet-under-bar';

/**
 * The old Aurora's Films page opened on its showcase, the home page's
 * ("films on garde comme l'ancien avec la vitrine", Hugo, 17 Nov 2026 at
 * 13:22): the titles rotating full width under the bar, then the page title,
 * then the categories beside the grid.
 *
 * The catalogue page cannot import the workspace's showcase (Nx boundaries:
 * portal-shared never depends on the workspace), so the app hands it a loader
 * here. Lazy, so the showcase's code stays in the home page's chunk and
 * opening the app loads nothing more. Null where nothing can fill it (the
 * PWA keeps no catalogue database): the page then keeps its featured title.
 */
export interface CatalogShowcaseLoader {
    (): Promise<Type<unknown>>;
    /**
     * The component once a load has resolved, else null. `import()` answers
     * after the page's first frame even when the code is there already: the
     * page takes the component from here first, so the showcase heads it from
     * its first render instead of pushing the title and cards down (R1).
     */
    readonly loaded?: () => Type<unknown> | null;
}

export const CATALOG_SHOWCASE =
    new InjectionToken<CatalogShowcaseLoader | null>('CATALOG_SHOWCASE', {
        factory: () => null,
    });

/** The inputs the catalogue page gives the showcase component. A type, not
 * an interface: `ngComponentOutletInputs` takes a `Record<string, unknown>`,
 * which only a type literal satisfies (the build's template check, TS2322). */
export type CatalogShowcaseInputs = {
    readonly playlistId: string;
    readonly contentType: 'vod' | 'series';
    /**
     * Changes with the page's catalogue (`catalogTitles` of its facade), not
     * with a sort or a page more: the showcase reads its titles again.
     */
    readonly revision: number;
    /**
     * The page's catalogue is still loading (an account being imported): the
     * showcase keeps its skeleton meanwhile, rather than nothing, then its
     * full height at once (3R-TEL-FILMS-SAUT-IMPORT-F5).
     */
    readonly importing: boolean;
};

/**
 * A command of the workspace the Films toolbar shows as one of the old
 * Aurora's buttons (T7a F4, films.md § 2.2): the same function as where the
 * workspace offers it, run from the page that cannot import it.
 */
export interface CatalogShowcaseCommand {
    readonly run: () => void;
    readonly enabled: Signal<boolean>;
    /** True while its work runs: the old "Refresh" read "Maj…", spinning. */
    readonly busy?: Signal<boolean>;
    /**
     * A number the button carries, `null` for none: the old « Catégories
     * (N) », lit while some categories are masked (C69 A, films.md § 2.2).
     */
    readonly count?: Signal<number | null>;
}

/** The commands the workspace lends the Films toolbar. */
export type CatalogShowcaseCommandSlot = 'refresh' | 'manageCategories';

/** One category of the workspace's column, as a pill of the Films page. */
export interface CatalogShowcaseCategory {
    /** The category's id, as text. */
    readonly id: string;
    /** The name the column shows. */
    readonly label: string;
}

/** A component of the workspace the Films page draws without importing it. */
export interface CatalogShowcaseNotice {
    readonly component: Type<unknown>;
    readonly inputs: Record<string, unknown>;
}

/**
 * The workspace's categories column, lent to the Films page on a phone held
 * upright (T-CATEGORIES-PASTILLES; Hugo, 7 Dec 2026 at 21:10, #2184): its
 * mock heads the tools with one row of pills — « Catégories (N) », « Tout »,
 * then each category in the column's order. Lent there only: on the PC the
 * column stands beside the grid, and the page draws no pill. « Catégories
 * (N) » is the `manageCategories` command, as the PC's button: it opened the
 * column as a page first (Hugo, 29 Dec 2026 at 16:17: « il me donne pas direct
 * les trucs a enleve il me met une page que je m'en fou completement »).
 */
export interface CatalogShowcaseCategories {
    /** The column's categories, in its order, without « Tout ». */
    readonly items: Signal<readonly CatalogShowcaseCategory[]>;
    /** The chosen category's id, `null` for « Tout ». */
    readonly chosenId: Signal<string | null>;
    /** How many categories `items` holds. */
    readonly count: Signal<number>;
    /** Shows a category's titles, as touching it in the column; `null`: all. */
    choose(id: string | null): void;
    /**
     * What the column says at its top, under the pills here: every French
     * category hidden, and the button that shows them again (4.64).
     */
    readonly notice?: Signal<CatalogShowcaseNotice | null>;
}

/**
 * What the catalogue page tells the workspace shell while it lays out as the
 * old Aurora's: the shell then runs the page under the bar and places its
 * categories column below the showcase and the title, the column rising with
 * the grid's scroll until it stays under the bar.
 */
@Injectable({ providedIn: 'root' })
export class CatalogShowcaseLayoutService {
    /** The account's "Refresh", lent by the shell. */
    readonly refresh = signal<CatalogShowcaseCommand | null>(null);
    /** The categories column's "Manage categories", lent by its sidebar. */
    readonly manageCategories = signal<CatalogShowcaseCommand | null>(null);
    /** The column's categories as pills, lent on a phone held upright only. */
    readonly categories = signal<CatalogShowcaseCategories | null>(null);
    /** True while a catalogue page shows the showcase layout. */
    readonly active = signal(false);
    /** Height, in px, of what runs above the categories (showcase + title). */
    readonly leadHeight = signal(0);
    /** The categories column, which reads its own start (`attachColumn`). */
    private column: HTMLElement | null = null;

    /**
     * The shell lends its categories column, which carries
     * `--catalog-lead-height`, so a page's measure moves it in the very frame
     * it is taken (`measureLead`). The column itself, not the shell's root:
     * inherited from there, each measure restyled the whole app, a second
     * time in the frame that opens Direct (5-DIRECT-F5). Returns the
     * hand-back, for the column's teardown.
     */
    attachColumn(element: HTMLElement): () => void {
        this.column = element;
        return () => {
            if (this.column === element) {
                this.column = null;
            }
        };
    }

    /**
     * A page measured what runs above the categories, from its
     * ResizeObserver. The signal alone moved the column at the next change
     * detection, a frame after the showcase had been drawn — at least one
     * frame, and on an app start that reopens Films, as long as the start
     * kept the main thread busy: the column stood at the top, over the
     * showcase fading in (3R-FILMS-CATEGORIES-SUR-VITRINE-AU-DEMARRAGE-F4),
     * and 386px too low when a showcase's skeleton left
     * (3R-COLONNE-CATEGORIES-UNE-IMAGE-EN-RETARD-F5). Written on the column
     * here as well: a style set in a ResizeObserver's callback is laid out
     * and painted in that same frame. The variable is read only under the
     * shell's `catalog-showcase` class, and the shell's own binding keeps it
     * afterwards — or removes it when the page leaves that layout.
     */
    measureLead(height: number): void {
        this.leadHeight.set(height);
        this.column?.style.setProperty('--catalog-lead-height', `${height}px`);
    }
    /**
     * True when the page itself never scrolls, only its grid — the old
     * Direct (T12 D3, `notes/ecrans-ancien/direct.md` « Fixe / défile »):
     * the column then stays where it starts, under the header, as tall as
     * what remains below it, instead of rising with the page.
     */
    readonly fixedLead = signal(false);
    /** The notices showing right now (`showNotice`). */
    private readonly notices = signal<ReadonlySet<object>>(new Set());
    /**
     * True while a notice heads the catalogue: the Xtream account's "showing
     * your saved catalog" strip, or the shell's offline banner (4-29). Run
     * under the bar, it would hide behind it: the shell starts the whole page
     * below the bar, its column `noticeHeight` lower
     * (DEFAUT-FILMS-SANS-VITRINE-PORTAIL-MUET-F7).
     */
    readonly noticeAbove = computed(() => this.notices().size > 0);
    /** The pages that read their place before they move (`beforeNotice`). */
    private readonly noticeReaders = new Set<() => void>();
    /** The height, in px, of each notice's band (`watchNotice`). */
    private readonly bands = signal<ReadonlyMap<object, number>>(new Map());
    /** Height, in px, of all the notices above the page. */
    readonly noticeHeight = computed(() =>
        [...this.bands().values()].reduce((sum, height) => sum + height, 0)
    );
    /** The pages whose top is still clear of the bar (`watchTop`). */
    private readonly clearTops = signal<ReadonlySet<object>>(new Set());
    /**
     * C276 a (Hugo, 1 Dec 2026 at 17:49: « 276 A »): with no showcase at its
     * top — a search (D558), or the showcase still loading — the page's title
     * starts 20px under the bar, and nothing passes under the bar until the
     * page scrolls. True meanwhile: the bar then rests, as on the pages below
     * it (C263 a), and takes its background back once the title goes under.
     */
    readonly topClear = computed(() => this.clearTops().size > 0);

    /**
     * Each page says whether its top is clear of the bar right now. Written
     * through `update`, never read: called from a page's effect, it must not
     * make that effect follow the report it writes (it would loop).
     */
    setTopClear(owner: object, clear: boolean): void {
        this.clearTops.update((tops) => {
            if (tops.has(owner) === clear) {
                return tops;
            }
            const next = new Set(tops);
            if (clear) {
                next.add(owner);
            } else {
                next.delete(owner);
            }
            return next;
        });
    }

    /**
     * Reports `owner`'s top as clear while the window is wide enough for the
     * page to run under the bar (`SHEET_UNDER_BAR_MEDIA`) and `mark` — a
     * pixel at the top of the page's title — is still below the bar's band,
     * the sheet's measure (`SheetUnderBarService.watch`). Returns the
     * function that stops watching and clears the report.
     */
    watchTop(owner: object, mark: Element): () => void {
        const view = mark.ownerDocument.defaultView;
        if (
            typeof view?.matchMedia !== 'function' ||
            typeof view.IntersectionObserver !== 'function'
        ) {
            return () => undefined;
        }
        const wide = view.matchMedia(SHEET_UNDER_BAR_MEDIA);
        let below = false;
        const decide = () => this.setTopClear(owner, wide.matches && below);
        const observer = new view.IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    below = entry.isIntersecting;
                }
                decide();
            },
            { rootMargin: `-${SHEET_BAR_BAND}px 0px 0px 0px` }
        );
        observer.observe(mark);
        wide.addEventListener('change', decide);
        return () => {
            observer.disconnect();
            wide.removeEventListener('change', decide);
            this.setTopClear(owner, false);
        };
    }

    /**
     * Each notice says whether it shows. Several can live at once (the
     * content gate's strip and "Recently added"'s own): one leaving never
     * lets go while another still shows.
     */
    showNotice(owner: object, shown: boolean): void {
        const notices = this.notices();
        if (notices.has(owner) === shown) {
            return;
        }
        const next = new Set(notices);
        if (shown) {
            next.add(owner);
        } else {
            next.delete(owner);
        }
        if (Boolean(next.size) !== Boolean(notices.size)) {
            for (const read of this.noticeReaders) read();
        }
        this.notices.set(next);
    }

    /**
     * Calls `read` just before the first notice comes and the last one leaves,
     * the page still where it was. An effect on `noticeAbove` ran too late for
     * the shell's own banner: the page was moved already, its list slid by the
     * bar's 90px (the browser's scroll anchoring), and that place was the one
     * kept. Returns the function that stops calling it.
     */
    beforeNotice(read: () => void): () => void {
        this.noticeReaders.add(read);
        return () => this.noticeReaders.delete(read);
    }

    /**
     * Measures a notice's band while it shows: the column, laid over the
     * page, goes under it in the frame that draws it (see `measureLead`).
     * Returns the function that stops measuring and takes its height back.
     */
    watchNotice(owner: object, band: HTMLElement): () => void {
        if (typeof ResizeObserver === 'undefined') {
            return () => undefined;
        }
        const keep = (change: (bands: Map<object, number>) => void) => {
            this.bands.update((bands) => {
                const next = new Map(bands);
                change(next);
                return next;
            });
            this.column?.style.setProperty(
                '--catalog-notice-height',
                `${untracked(this.noticeHeight)}px`
            );
        };
        // Its laid-out size, to the tenth. `offsetHeight` rounds: the column
        // would miss the band's foot. Its rect shrinks with the app while the
        // intro plays, and nothing says it again once the app is whole: with
        // no network from the start, the column stayed over the platforms.
        const observer = new ResizeObserver(([entry]) =>
            keep((bands) => bands.set(owner, entry.borderBoxSize[0].blockSize))
        );
        observer.observe(band, { box: 'border-box' });
        return () => {
            observer.disconnect();
            keep((bands) => bands.delete(owner));
        };
    }

    /**
     * Lends the toolbar a command until the returned function takes it back;
     * a later lender's command is never taken back by an earlier one.
     */
    lend(
        slot: CatalogShowcaseCommandSlot,
        command: CatalogShowcaseCommand
    ): () => void {
        this[slot].set(command);
        return () => {
            if (this[slot]() === command) {
                this[slot].set(null);
            }
        };
    }

    /**
     * Lends the page the column's categories until the returned function
     * takes them back; as `lend`, a later lender's are never taken back by an
     * earlier one.
     */
    lendCategories(categories: CatalogShowcaseCategories): () => void {
        this.categories.set(categories);
        return () => {
            if (this.categories() === categories) {
                this.categories.set(null);
            }
        };
    }
}
