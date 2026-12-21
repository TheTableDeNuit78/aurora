import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import {
    MAT_SNACK_BAR_DATA,
    MatSnackBarLabel,
} from '@angular/material/snack-bar';
import {
    SourceRemovalToastComponent,
    type SourceRemovalToastData,
} from '@iptvnator/playlist/shared/ui';

export interface CatalogHiddenToastData extends SourceRemovalToastData {
    /** The hidden title, under « Masqué ». */
    name: string;
    /** Where the list of hidden titles is. */
    hint: string;
}

/**
 * « Masqué » as the old app drew it (`ToastHost.tsx`, `styles.css` `.toast`):
 * the green check, then in one column « Masqué », the name, where the list is
 * and « Annuler » under them, and the cross at the top. The undo, the close
 * and the focus are the removal toast's own.
 */
@Component({
    selector: 'app-catalog-hidden-toast',
    imports: [MatIcon, MatSnackBarLabel],
    template: `
        <mat-icon
            class="hidden-toast__icon"
            svgIcon="check_circle"
            aria-hidden="true"
        />
        <div matSnackBarLabel class="hidden-toast__body">
            <span class="hidden-toast__title">{{ data.message }}</span>
            <span class="hidden-toast__name">{{ data.name }}</span>
            <span class="hidden-toast__hint">{{ data.hint }}</span>
            <button
                #undo
                type="button"
                class="hidden-toast__undo"
                (click)="ref.dismissWithAction()"
            >
                {{ data.undoLabel }}
            </button>
        </div>
        <button
            type="button"
            class="hidden-toast__close"
            (click)="close()"
            [attr.aria-label]="data.closeLabel"
        >
            <mat-icon svgIcon="close" />
        </button>
    `,
    styleUrl: './catalog-hidden-toast.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CatalogHiddenToastComponent extends SourceRemovalToastComponent {
    override readonly data = inject<CatalogHiddenToastData>(MAT_SNACK_BAR_DATA);
}
