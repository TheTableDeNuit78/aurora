import {
    ChangeDetectionStrategy,
    Component,
    inject,
    ViewEncapsulation,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import {
    MAT_DIALOG_DATA,
    MatDialogConfig,
    MatDialogRef,
} from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { DIALOG_CLOSES_AT_ONCE } from '@iptvnator/ui/components/dialog-size';

/** The dialog panel and its veil, styled by this component's sheet. */
export const CATALOG_CHOICE_PANEL = 'catalog-choice-panel';
export const CATALOG_CHOICE_BACKDROP = 'catalog-choice-backdrop';

export interface CatalogChoiceOption<T> {
    readonly value: T;
    readonly labelKey: string;
}

/** What the sheet lists: its title, its rows, the one already chosen. */
export interface CatalogChoiceSheet<T> {
    readonly titleKey: string;
    readonly options: readonly CatalogChoiceOption<T>[];
    readonly chosen: T;
}

/** The row touched; Escape or the veil close with nothing. */
export interface CatalogChoice<T> {
    readonly value: T;
}

/**
 * A choice of Films' tools on a phone held upright (T-FEUILLES-OUTILS ; Hugo,
 * 7 Dec 2026 at 19:53, #2170 ; 21:10, #2184): the mock's sheet that rises from
 * the bottom over a veil (`notes/maquettes-appareils/maquettes/films.html`,
 * « Trier les films », « Montrer » ; `appareils.css:483-486`) — a handle, the
 * title, one row per choice, the chosen one ending with a ✓. Touching a row
 * chooses it and closes the sheet; the veil or Escape close it unchanged.
 */
@Component({
    selector: 'app-catalog-choice-sheet',
    imports: [MatIcon, TranslatePipe],
    templateUrl: './catalog-choice-sheet.component.html',
    styleUrl: './catalog-choice-sheet.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    // The veil and the dialog surface live outside the component.
    encapsulation: ViewEncapsulation.None,
})
export class CatalogChoiceSheetComponent {
    readonly sheet = inject<CatalogChoiceSheet<unknown>>(MAT_DIALOG_DATA);
    private readonly ref =
        inject<
            MatDialogRef<CatalogChoiceSheetComponent, CatalogChoice<unknown>>
        >(MatDialogRef);

    choose(value: unknown): void {
        this.ref.close({ value });
    }
}

/** Glued to the bottom on the whole width; focus on the chosen row. */
export function catalogChoiceSheetConfig<T>(
    sheet: CatalogChoiceSheet<T>
): MatDialogConfig<CatalogChoiceSheet<T>> {
    return {
        ...DIALOG_CLOSES_AT_ONCE,
        data: sheet,
        panelClass: CATALOG_CHOICE_PANEL,
        backdropClass: CATALOG_CHOICE_BACKDROP,
        position: { bottom: '0' },
        width: '100vw',
        // Material caps a dialog at 80vw (its own `maxWidth`).
        maxWidth: '100vw',
        ariaLabelledBy: 'catalog-choice-sheet-title',
        autoFocus: '.catalog-choice-sheet__row.is-chosen',
        restoreFocus: true,
    };
}
