import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
} from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import type { CoverSize } from '@iptvnator/shared/interfaces';
import { DashboardHeroComponent } from '../rails/dashboard-hero.component';
import { DASHBOARD_HERO_DECODE_FIRST } from '../rails/dashboard-hero-image-decoder';
import { DASHBOARD_HERO_SOURCES } from '../rails/dashboard-hero-sources';
import { CatalogHeroSources } from './catalog-hero-sources';

/**
 * The old Aurora's Films showcase (`notes/ecrans-ancien/films.md` § 0 bis,
 * `BandeauVitrine` under the bar): the home page's showcase itself — its
 * plate, buttons, star and five named thumbnails — fed with this account's
 * newest films instead of the home page's picks. The catalogue page loads it
 * through `CATALOG_SHOWCASE`. The showcase features no channel, so no live
 * programme guide is loaded for it.
 */
@Component({
    selector: 'lib-catalog-hero',
    imports: [DashboardHeroComponent],
    template: '<lib-dashboard-hero />',
    styleUrl: './catalog-hero.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        CatalogHeroSources,
        { provide: DASHBOARD_HERO_SOURCES, useExisting: CatalogHeroSources },
        // The page draws its grid in the same frames: no wide image holds
        // one of them while it decodes (#11, 27 Nov 2026).
        { provide: DASHBOARD_HERO_DECODE_FIRST, useValue: true },
    ],
    host: {
        'data-test-id': 'catalog-hero',
        // The room kept under it follows the cards' size (the stylesheet).
        '[attr.data-cover-size]': 'coverSize()',
    },
})
export class CatalogHeroComponent {
    readonly playlistId = input.required<string>();
    readonly contentType = input<'vod' | 'series'>('vod');
    /** Changes when the page's catalogue may have changed. */
    readonly revision = input(0);
    /** The page's catalogue is still loading (an account being imported). */
    readonly importing = input(false);
    private readonly settings = inject(SettingsStore);
    /** The grid's own size, the one the page's size pill sets. */
    protected readonly coverSize = computed<CoverSize>(
        () => this.settings.coverSize?.() ?? 'medium'
    );

    constructor() {
        const sources = inject(CatalogHeroSources);
        effect(() => {
            sources.playlistId.set(this.playlistId());
            sources.contentType.set(this.contentType());
            sources.revision.set(this.revision());
            sources.importing.set(this.importing());
        });
    }
}
