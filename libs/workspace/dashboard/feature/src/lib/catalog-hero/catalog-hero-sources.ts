import {
    computed,
    effect,
    inject,
    Injectable,
    Injector,
    signal,
    untracked,
} from '@angular/core';
import {
    hiddenTitleKey,
    hiddenTitleKeysOf,
    XtreamHiddenTitlesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import type { PortalAddedItem } from '@iptvnator/shared/interfaces';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import {
    DashboardHeroShownTitles,
    type DashboardHeroSourcesOverride,
} from '../rails/dashboard-hero-sources';
import {
    dashboardHeroItemKey,
    type DashboardHeroSource,
} from '../rails/dashboard-hero-slides.utils';
import { CatalogHeroKept } from './catalog-hero-kept';
import { createStoreTitlesReader } from './catalog-hero-store-titles';

/** The old Films showcase's five rotating titles (`VITRINE_TITRES`, D732). */
export const CATALOG_HERO_TITLES = 5;

/**
 * How many of the newest titles are read to find this account's five: the
 * query spans every account, the newest first. One read when the page opens,
 * after the grid's own.
 */
export const CATALOG_HERO_READ = 100;

function hasArtwork(item: PortalAddedItem): boolean {
    return !!(item.poster_url?.trim() || item.backdrop_url?.trim());
}

/**
 * The titles Films features: this account's newest additions (the list comes
 * newest first), those with artwork first, and not those the home page's
 * showcase features — the old Aurora took others there too (D286); they only
 * come back to fill the five.
 */
export function pickCatalogHeroSources(
    items: readonly PortalAddedItem[],
    playlistId: string,
    homeKeys: ReadonlySet<string>,
    count = CATALOG_HERO_TITLES
): DashboardHeroSource[] {
    const rank = (item: PortalAddedItem) =>
        (hasArtwork(item) ? 0 : 2) +
        (homeKeys.has(dashboardHeroItemKey(item)) ? 1 : 0);
    return items
        .filter((item) => item.playlist_id === playlistId)
        .map((item, index) => ({ item, index, rank: rank(item) }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .slice(0, count)
        .map(({ item }) => ({ kind: 'added' as const, item }));
}

/** The same titles, in the same order, with the same images. */
function sameTitles(
    a: readonly DashboardHeroSource[],
    b: readonly DashboardHeroSource[]
): boolean {
    const look = ({ item }: DashboardHeroSource) =>
        [
            dashboardHeroItemKey(item),
            item.title,
            item.poster_url ?? '',
            item.backdrop_url ?? '',
        ].join('\u0000');
    return a.length === b.length && a.every((s, i) => look(s) === look(b[i]));
}

/**
 * Films' titles for the home page's showcase (`DASHBOARD_HERO_SOURCES`):
 * read from the catalogue database when the account is known, then again
 * each time the page's catalogue changes (`revision`): an account just added
 * is still being written to the database when Films first opens (measured in
 * the e2e, 17 Nov 2026), and a category hidden meanwhile takes its films out
 * (the database read leaves hidden categories out). A read that brings the
 * same titles changes nothing on screen. Away from the desktop app, the
 * titles come from the account's store instead (T-CATALOGUE-A).
 */
@Injectable()
export class CatalogHeroSources implements DashboardHeroSourcesOverride {
    private readonly data = inject(DashboardDataService);
    private readonly shown = inject(DashboardHeroShownTitles);
    private readonly downloads = inject(DownloadsService);
    private readonly injector = inject(Injector);
    private readonly kept = inject(CatalogHeroKept);
    /**
     * T-CATALOGUE-A (Hugo, 7 Dec 2026 at 19:53, #2170: « fait les autres
     * ecrans de telephone »): the catalogue database is the desktop app's
     * only (`getGlobalRecentlyAddedItems` answers nothing elsewhere); on the
     * phone, the account's store holds its whole catalogue. The store is
     * asked for there only, at the first read: the desktop app never reads
     * it.
     */
    private readonly fromStore = !inject(RuntimeCapabilitiesService)
        .supportsPortalActivityStorage;
    private readonly readStore = createStoreTitlesReader(CATALOG_HERO_READ);

    readonly playlistId = signal<string | null>(null);
    readonly contentType = signal<'vod' | 'series'>('vod');
    /** Changes when the page's catalogue may have changed. */
    readonly revision = signal(0);
    /** The page's catalogue is still loading (an account being imported). */
    readonly importing = signal(false);
    private readonly items = signal<readonly PortalAddedItem[] | null>(null);
    /** The `revision` the latest read answered for. */
    private readonly answered = signal<number | null>(null);
    /** The account and type `items` belong to (or are being read for). */
    private itemsFor: string | null = null;
    /** Only the latest read may answer. */
    private reads = 0;

    /**
     * C73 B: the titles hidden by hand from this screen leave the showcase
     * as they leave the grid — the old one's did (`MoviesPage.tsx:154`).
     */
    private readonly hiddenTitles = inject(XtreamHiddenTitlesService);
    private readonly hiddenKeys = computed(
        () => hiddenTitleKeysOf(this.hiddenTitles.titles())[this.contentType()]
    );

    /**
     * 3R-TEL-FILMS-SAUT-IMPORT-F5 (10 Dec 2026): an account being imported
     * has no title yet — read empty, the showcase rendered nothing, then its
     * whole height at once when the import ended (90 then 480 px on a phone,
     * every row below pushed down). With nothing to feature it keeps loading
     * while the import runs, then until the read of the cards it brought has
     * answered: the import ends and the cards arrive in the same tick, before
     * that read — the showcase must not see « nothing » in between (its
     * skeleton, once gone, never comes back).
     */
    readonly loading = computed(
        () =>
            this.items() === null ||
            (this.sources().length === 0 &&
                (this.importing() || this.answered() !== this.revision()))
    );
    /** Films' download round: films only, where the app downloads. */
    readonly offersDownload = computed(
        () => this.downloads.isAvailable() && this.contentType() === 'vod'
    );
    /**
     * Every title of this account read, in Films' order: the showcase takes
     * the first five it can feature (one with no wide image gives its place
     * to the next, as on the home page).
     */
    readonly sources = computed(() => {
        const playlistId = this.playlistId();
        const hidden = this.hiddenKeys();
        return playlistId
            ? pickCatalogHeroSources(
                  (this.items() ?? []).filter(
                      (item) => !hidden.has(hiddenTitleKey(item.title ?? ''))
                  ),
                  playlistId,
                  this.shown.keys(),
                  CATALOG_HERO_READ
              )
            : [];
    });

    constructor() {
        effect(() => {
            const playlistId = this.playlistId();
            const contentType = this.contentType();
            const revision = this.revision();
            if (!playlistId) {
                return;
            }
            untracked(() => {
                const fresh = this.itemsFor !== `${playlistId}::${contentType}`;
                void this.load(playlistId, contentType, fresh, revision);
            });
        });
    }

    private async load(
        playlistId: string,
        contentType: 'vod' | 'series',
        fresh: boolean,
        revision: number
    ): Promise<void> {
        const read = ++this.reads;
        const page = `${playlistId}::${contentType}`;
        // The store answers at once: nothing to show meanwhile.
        const kept = this.fromStore ? null : this.kept.open(page);
        if (fresh) {
            // Another account or type: its titles only, the ones it showed
            // last until this read answers; the first time, a skeleton.
            this.itemsFor = page;
            this.items.set(kept?.last ?? null);
        }
        let items: readonly PortalAddedItem[] | null = null;
        try {
            // The store fills while the page opens: each new list of the
            // account's titles (`revision`) reads it again.
            items = this.fromStore
                ? this.readStore(
                      this.injector.get(XtreamStore),
                      playlistId,
                      contentType
                  )
                : await this.data.getGlobalRecentlyAddedItems(
                      contentType,
                      CATALOG_HERO_READ
                  );
        } catch (error) {
            console.warn(
                '[CatalogHero] Failed to read the newest titles',
                error
            );
        }
        const current =
            read === this.reads &&
            this.playlistId() === playlistId &&
            this.contentType() === contentType;
        if (!current) {
            return;
        }
        this.answered.set(revision);
        // A failed re-read keeps the titles on screen; a failed first read
        // shows nothing rather than a skeleton for ever.
        if (items === null && this.items() !== null) {
            return;
        }
        if (items) kept?.keep(items);
        const next = items ?? [];
        const before = this.items();
        // The same titles: the slides stay as they are (no restart when the
        // catalogue changes further down).
        if (
            before !== null &&
            sameTitles(
                this.pick(before, playlistId),
                this.pick(next, playlistId)
            )
        ) {
            return;
        }
        this.items.set(next);
    }

    private pick(
        items: readonly PortalAddedItem[],
        playlistId: string
    ): DashboardHeroSource[] {
        return pickCatalogHeroSources(
            items,
            playlistId,
            this.shown.keys(),
            CATALOG_HERO_READ
        );
    }
}
