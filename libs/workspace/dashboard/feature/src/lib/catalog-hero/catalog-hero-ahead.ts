import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import {
    hiddenTitleKey,
    hiddenTitleKeysOf,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import { DatabaseService } from '@iptvnator/services';
import type { PortalAddedItem } from '@iptvnator/shared/interfaces';
import { PicturesKept } from '@iptvnator/ui/components';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import { DASHBOARD_HERO_SCREEN_PIXELS } from '../rails/dashboard-hero-image-decoder';
import { DashboardHeroShownTitles } from '../rails/dashboard-hero-sources';
import { DashboardHeroStills } from '../rails/dashboard-hero-still';
import { DashboardHeroTmdbService } from '../rails/dashboard-hero-tmdb.service';
import { dashboardHeroWideImages } from '../rails/dashboard-hero-wide-images';
import { CatalogHeroKept } from './catalog-hero-kept';
import {
    CATALOG_HERO_READ,
    CATALOG_HERO_TITLES,
    pickCatalogHeroSources,
} from './catalog-hero-sources';

/** Titles looked at to find five with a wide image: past them, the click's. */
const LOOKED_AT = 12;

/** A film or a channel is there; the player drawn ahead (`player-rehearsal.ts`) is none. */
export function playerOnThePage(page: Document): boolean {
    return Array.from(page.querySelectorAll('video')).some(
        (video) => !video.closest('[data-rehearsal]')
    );
}

/**
 * Films' and Series' showcase made ready before their tab is clicked
 * (5-FILMS-VITRINE-PRETE-AVANT-LE-CLIC-F8). Asked for by the click, its five
 * titles, then TMDB's answers, then their wide images came one after the
 * other: the top of the page went on changing for half a second (577 and
 * 562 ms, 24 Dec 2026).
 *
 * The first one is drawn too, as a visit leaves it for the next
 * (`DashboardHeroStills`): loaded only, it was decoded by the first click,
 * and the title waited for it (95 to 163 ms, 30 Dec 2026,
 * 5-FILMS-1ER-CLIC-PROFIL-NEUF-F7).
 *
 * The page's own reads keep the last word: this one only fills what they
 * start from (`CatalogHeroKept`, TMDB's answers, the pictures loaded).
 */
@Injectable({ providedIn: 'root' })
export class CatalogHeroAhead {
    private readonly db = inject(DatabaseService);
    private readonly data = inject(DashboardDataService);
    private readonly kept = inject(CatalogHeroKept);
    private readonly tmdb = inject(DashboardHeroTmdbService);
    private readonly shown = inject(DashboardHeroShownTitles);
    private readonly hiddenTitles = inject(XtreamHiddenTitlesService);
    private readonly pictures = inject(PicturesKept);
    private readonly stills = inject(DashboardHeroStills);
    private readonly screenPixels = inject(DASHBOARD_HERO_SCREEN_PIXELS);
    private readonly document = inject(DOCUMENT);
    /** The database's revision each page's titles were read on. */
    private readonly readOn = new Map<string, number>();

    /** One title after the other, for as long as the page is at rest. */
    async prepare(
        playlistId: string,
        contentType: 'vod' | 'series',
        resting: () => boolean
    ): Promise<void> {
        const items = await this.newest(playlistId, contentType);
        const hidden = hiddenTitleKeysOf(this.hiddenTitles.titles())[
            contentType
        ];
        const sources = pickCatalogHeroSources(
            items.filter(
                (item) => !hidden.has(hiddenTitleKey(item.title ?? ''))
            ),
            playlistId,
            this.shown.keys(),
            LOOKED_AT
        );
        let places = 0;
        for (const { item } of sources) {
            if (places === CATALOG_HERO_TITLES || !resting()) return;
            // The one the showcase shows, in its order.
            const [url] = dashboardHeroWideImages(
                item,
                await this.tmdb.getExtrasAhead(item),
                this.screenPixels
            );
            // No wide image: its place goes to the next, as on the page.
            if (!url) continue;
            places += 1;
            // What plays needs the line more than a page not opened yet.
            if (resting() && !playerOnThePage(this.document)) {
                await this.load(contentType, url);
                // One that did not load is not asked for a second time.
                if (places === 1 && this.pictures.of(contentType).has(url)) {
                    this.stills.keep(url);
                }
            }
        }
    }

    /**
     * Its newest titles, read again only once the database changed: they are
     * asked for after every page opened (5-AVANCE-REFAITE-A-CHAQUE-PAGE-F1).
     * The revision is asked before the read: a change during it reads again.
     */
    private async newest(
        playlistId: string,
        contentType: 'vod' | 'series'
    ): Promise<readonly PortalAddedItem[]> {
        const page = `${playlistId}::${contentType}`;
        const { last, keep } = this.kept.open(page);
        const revision = await this.db.getCatalogRevision().catch(() => null);
        if (last && revision !== null && this.readOn.get(page) === revision) {
            return last;
        }
        const titles = await this.data.getGlobalRecentlyAddedItems(
            contentType,
            CATALOG_HERO_READ
        );
        keep(titles);
        if (revision === null) this.readOn.delete(page);
        else this.readOn.set(page, revision);
        return titles;
    }

    /** Loaded, not decoded here: that would take from the page shown. */
    private load(screen: string, url: string): Promise<void> {
        const pictures = this.pictures.of(screen);
        if (pictures.has(url)) return Promise.resolve();
        const image = this.document.createElement('img');
        image.decoding = 'async';
        return new Promise((resolve) => {
            image.onerror = () => resolve();
            image.onload = () => {
                pictures.keep(url, image.naturalWidth * image.naturalHeight);
                resolve();
            };
            image.src = url;
        });
    }
}
