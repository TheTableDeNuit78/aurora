import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * A page's own « Rechercher dans cette liste… » (C200 b, Hugo, 29 Nov 2026 at
 * 18:05: « Q2, oui » — the field kept on Downloads, Favourites, History and
 * Accounts, while the bar's magnifier looks through the whole account). The
 * same field as Films' and Direct's (C61 1 B, C70 A): the toolbar's
 * `list-search` look, the same text. It only shows what it is given and says
 * each keystroke; the page lends it the shell's list search
 * (`CATALOG_LIST_SEARCH`: its pause, its `q`).
 */
@Component({
    selector: 'app-list-search-field',
    imports: [MatIcon, TranslatePipe],
    template: `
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
                data-test-id="page-list-search"
                [value]="value()"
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
    `,
    styleUrl: './list-search-field.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ListSearchFieldComponent {
    /** What the list is filtered by, as typed. */
    readonly value = input('');
    /** A keystroke, or Escape clearing the field. */
    readonly valueInput = output<string>();

    onInput(event: Event): void {
        const field = event.target as HTMLInputElement | null;
        this.valueInput.emit(field?.value ?? '');
    }
}
