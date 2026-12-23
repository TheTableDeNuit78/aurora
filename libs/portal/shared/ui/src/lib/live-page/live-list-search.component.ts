import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { CATALOG_LIST_SEARCH } from '@iptvnator/portal/shared/util';

/**
 * Direct's « Rechercher dans cette liste… » (C70 A, Hugo, 18 Nov 2026 at
 * 20:05: « La loupe permettrait de rechercher des choses dans tout, dans
 * film, dans série, etc. »): the old Direct's field at the head of its
 * toolbar (`notes/ecrans-ancien/direct.md` § 6), as on Films (C61 1 B). It
 * filters the channels where they are — the tiles of every channel, or a
 * category's list — by the list search the shell lends
 * (`CATALOG_LIST_SEARCH`: its pause, its `q`), while the bar's search looks
 * through the whole account. Outside the shell there is none: no field.
 */
@Component({
    selector: 'app-live-list-search',
    imports: [MatIcon, TranslatePipe],
    template: `
        @if (search; as list) {
            <label class="catalog-list-search">
                <mat-icon
                    class="catalog-list-search__icon"
                    aria-hidden="true"
                    svgIcon="search"
                />
                <input
                    type="search"
                    spellcheck="false"
                    autocomplete="off"
                    data-test-id="catalog-list-search"
                    [value]="list.query()"
                    (input)="onInput($event)"
                    (search)="onInput($event)"
                    [placeholder]="
                        'WORKSPACE.SHOWCASE_TOOLBAR.SEARCH_LIST' | translate
                    "
                    [attr.aria-label]="
                        'WORKSPACE.SHOWCASE_TOOLBAR.SEARCH_LIST' | translate
                    "
                />
            </label>
            <span class="live-list-search-hint" aria-hidden="true">{{
                'WORKSPACE.SHOWCASE_TOOLBAR.SEARCH_LIST' | translate
            }}</span>
        }
    `,
    styleUrl: './live-list-search.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LiveListSearchComponent {
    protected readonly search = inject(CATALOG_LIST_SEARCH);

    /** A keystroke, or Escape clearing the field. */
    onInput(event: Event): void {
        const field = event.target as HTMLInputElement | null;
        this.search?.input(field?.value ?? '');
    }
}
