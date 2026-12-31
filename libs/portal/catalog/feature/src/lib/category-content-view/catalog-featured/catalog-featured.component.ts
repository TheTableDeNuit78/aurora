import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    linkedSignal,
    output,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { NetworkAbsences } from '@iptvnator/services';
import { PosterTwins, SheetPrefetchDirective } from '@iptvnator/ui/components';
import { TranslatePipe } from '@ngx-translate/core';
import type {
    CatalogFeatured,
    CatalogFeaturedSourceItem,
} from './catalog-featured';

/**
 * The featured title above the "All items" grid of Films and Series (see
 * `pickCatalogFeatured`). Its box keeps the same height before the first page
 * arrives (`featured` null) and after, so the grid below never moves — no
 * layout shift. The poster is shown whole, never cropped nor enlarged
 * (Hugo, point 18 of 17 Nov. 2026), and binds no load listener: painting it
 * never wakes change detection.
 */
@Component({
    selector: 'app-catalog-featured',
    imports: [MatIcon, SheetPrefetchDirective, TranslatePipe],
    templateUrl: './catalog-featured.component.html',
    styleUrl: './catalog-featured.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'catalog-featured',
        'data-test-id': 'catalog-featured',
    },
})
export class CatalogFeaturedComponent {
    readonly featured =
        input<CatalogFeatured<CatalogFeaturedSourceItem> | null>(null);
    readonly opened = output<CatalogFeaturedSourceItem>();
    /**
     * C145 d2: « Détails » held by the pointer or the keyboard frame for
     * 0.15 s (`urgent` once its main button is down): the host can fetch the
     * featured title's sheet before the click.
     */
    readonly prefetch = output<{
        item: CatalogFeaturedSourceItem;
        urgent: boolean;
    }>();

    private readonly twins = inject(PosterTwins);

    private readonly absences = inject(NetworkAbsences);

    /**
     * The addresses that failed to load, until another title is featured or a
     * missing network is back.
     */
    private readonly failedPosters = linkedSignal<string, ReadonlySet<string>>({
        source: () =>
            `${this.absences.rounds()} ${this.featured()?.poster ?? ''}`,
        computation: () => new Set<string>(),
    });

    /**
     * Asked as the grid below and the sheet it opens ask it
     * (5-AFFICHES-TAILLE-VITRINE-F8): 168px wide at most here, and a phone
     * loads it without showing it.
     */
    readonly poster = computed(() => {
        const failed = this.failedPosters();
        return (
            this.twins
                .cardAddresses(this.featured()?.poster)
                .find((url) => !failed.has(url)) ?? null
        );
    });

    onPosterError(url: string): void {
        this.failedPosters.update((failed) => new Set(failed).add(url));
    }

    open(): void {
        const featured = this.featured();
        if (featured) this.opened.emit(featured.item);
    }
}
