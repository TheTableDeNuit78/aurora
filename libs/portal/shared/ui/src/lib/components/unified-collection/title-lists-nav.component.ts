import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import type { TitleListsScreen } from './unified-collection-title-lists';

/**
 * Idea 122: « Mes favoris », his lists and « Nouvelle liste » — a column to
 * the left of the favourites on the PC, a second row of pills under the four
 * on a phone or in a narrow window (where « Tout » is the way back).
 */
@Component({
    selector: 'app-title-lists-nav',
    imports: [MatIconModule, TranslatePipe],
    template: `
        <div
            class="title-lists"
            role="group"
            [attr.aria-label]="'TITLE_LISTS.NAV' | translate"
        >
            <button
                type="button"
                class="title-lists__one title-lists__all"
                data-test-id="title-lists-all"
                [class.is-on]="!screen().opened()"
                [attr.aria-pressed]="!screen().opened()"
                (click)="screen().open(null)"
            >
                <mat-icon aria-hidden="true" svgIcon="star_border" />
                <span class="title-lists__name">{{
                    'TITLE_LISTS.ALL' | translate
                }}</span>
                @if (favorites() > 0) {
                    <span class="title-lists__count" aria-hidden="true">{{
                        favorites()
                    }}</span>
                }
            </button>
            @for (list of screen().entries(); track list.id) {
                @let on = screen().opened()?.id === list.id;
                <button
                    type="button"
                    class="title-lists__one"
                    data-test-id="title-list"
                    [class.is-on]="on"
                    [attr.aria-pressed]="on"
                    [attr.title]="list.name || null"
                    (click)="screen().open(list.id)"
                >
                    <mat-icon aria-hidden="true" svgIcon="bookmark_border" />
                    <span class="title-lists__name">{{
                        list.name || ('TITLE_LISTS.LATER' | translate)
                    }}</span>
                    @if (list.count > 0) {
                        <span class="title-lists__count" aria-hidden="true">{{
                            list.count
                        }}</span>
                    }
                </button>
            }
            <button
                type="button"
                class="title-lists__one title-lists__new"
                data-test-id="title-list-new"
                (click)="screen().make()"
            >
                <mat-icon aria-hidden="true" svgIcon="add" />
                <span class="title-lists__name">{{
                    'TITLE_LISTS.NEW' | translate
                }}</span>
            </button>
        </div>
    `,
    styleUrl: './title-lists-nav.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TitleListsNavComponent {
    readonly screen = input.required<TitleListsScreen>();
    /** How many favourites the page holds. */
    readonly favorites = input(0);
}
