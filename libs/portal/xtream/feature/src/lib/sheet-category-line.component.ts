import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
    injectSheetCategoryName,
    type SheetCategoryKind,
} from './sheet-category-names.service';

/**
 * 3R-FICHE-NOM-CATEGORIE (Hugo, 6 Dec 2026, 23:40): « Films › Action [FR] »,
 * the title's OWN category, in small under its title — wherever the sheet
 * opened from (« Nouveautés », Home, a search, Favoris), not the category
 * the menu last chose. A hidden category is named too: that is how the
 * category boxes are checked. Nothing without a known name.
 *
 * The name comes from the lists already in memory; a category they lack
 * (Electron leaves hidden ones out of them) from one quick read of the
 * local base per account and kind, shared with the language chip and
 * redone once the account is refreshed (`SheetCategoryNamesService`) —
 * never a request to the provider.
 */
@Component({
    selector: 'app-sheet-category-line',
    imports: [TranslatePipe],
    template: `
        @if (name(); as categoryName) {
            <p class="sheet-category" data-test-id="detail-category">
                {{ kindLabelKey() | translate }} › {{ categoryName }}
            </p>
        }
    `,
    styles: `
        /* A line of its own atop the small facts, as « Prochain épisode »
           (next-episode-line.component.ts): close under the title. */
        :host {
            display: block;
            flex-basis: 100%;
            margin: -6px 0 4px;
        }
        :host(.sheet-category-line--empty) {
            display: none;
        }
        .sheet-category {
            margin: 0;
            color: var(--app-muted-color, #9494a4);
            font-size: 13px;
            line-height: 1.4;
            overflow-wrap: anywhere;
        }
    `,
    host: { '[class.sheet-category-line--empty]': '!name()' },
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SheetCategoryLineComponent {
    readonly kind = input.required<SheetCategoryKind>();
    /** The title's own `category_id`, the provider's. */
    readonly categoryId = input<string | number | null | undefined>(null);

    protected readonly kindLabelKey = computed(() =>
        this.kind() === 'movie'
            ? 'WORKSPACE.SHELL.BAR.MOVIES'
            : 'WORKSPACE.SHELL.BAR.SERIES'
    );
    /**
     * The title's own category name — the one the language chip reads first
     * (`SheetCategoryNamesService`); null, and no line, when unknown.
     */
    readonly name = injectSheetCategoryName(
        () => this.kind(),
        () => this.categoryId()
    );
}
