import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services';
import {
    CATALOG_LIST_SEARCH,
    PORTAL_CATALOG_FACADE,
} from '@iptvnator/portal/shared/util';
import { elsewherePlaces } from './catalog-search-elsewhere';

/**
 * Films' and Series' empty list, the old Aurora's: « Rien à afficher ici. »
 * (its `Empty`, films.md § 8), and for a search in a category, where the rest
 * of the catalogue has it (its `VideAilleurs`, D635), with the way there.
 */
@Component({
    selector: 'app-catalog-empty-list',
    imports: [MatIcon, TranslatePipe],
    templateUrl: './catalog-empty-list.component.html',
    styleUrl: './catalog-empty-list.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CatalogEmptyListComponent {
    private readonly catalog = inject(PORTAL_CATALOG_FACADE);
    private readonly router = inject(Router);
    private readonly translate = inject(TranslateService);
    private readonly listSearch = inject(CATALOG_LIST_SEARCH);

    readonly term = input('');
    /** Idea 65: a platform with nothing here, and the way back. */
    protected readonly platforms = this.catalog.platforms;

    /** The categories that have it; null: nothing to say about them. */
    protected readonly elsewhere = computed(() =>
        this.term().trim() ? (this.catalog.searchElsewhere?.() ?? null) : null
    );
    protected readonly genre = computed(
        () => this.catalog.selectedCategoryTitle() ?? ''
    );
    protected readonly words = computed(() => this.term().trim());
    /** « FILMS » or « SERIES », the texts' own. */
    protected readonly kind = computed(() =>
        this.catalog.contentType() === 'series' ? 'SERIES' : 'FILMS'
    );
    /** Read again when the app changes language, in that language. */
    private readonly languageTick = injectTranslationTick();
    protected readonly places = computed(() => {
        this.languageTick();
        return elsewherePlaces(
            this.elsewhere() ?? [],
            this.kind(),
            (key, params) => this.translate.instant(key, params),
            this.translate.currentLang || this.translate.defaultLang || 'en'
        );
    });

    /** « Tout », the same words in its field. */
    protected searchAll(): void {
        const root = this.root();
        if (!root) return;
        void this.router.navigate(
            [...root, this.kind() === 'SERIES' ? 'series' : 'vod'],
            { queryParams: { q: this.words() } }
        );
    }

    /** The Search page, the same words. */
    protected searchEverywhere(): void {
        const root = this.root();
        if (!root) return;
        void this.router.navigate([...root, 'search'], {
            queryParams: { q: this.words() },
        });
    }

    protected clear(): void {
        this.listSearch?.input('');
    }

    private root(): string[] | null {
        const id = this.catalog.playlist()?.id;
        return id ? ['/workspace', 'xtreams', id] : null;
    }
}
