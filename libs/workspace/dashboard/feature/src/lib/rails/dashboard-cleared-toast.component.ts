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

export interface DashboardClearedToastData extends SourceRemovalToastData {
    /** How many left the row, under the title: « 2 titres commencés ». */
    detail: string;
}

/**
 * The old Aurora's message after « Vider » (`HomePage.tsx:563-577`,
 * `accueil.md` 602-603), drawn as its toasts were (`ToastHost.tsx`,
 * `styles.css` `.toast`): the green check, then in one column « Retiré de
 * l'Accueil », how many, and « Annuler » under them, and the cross at the
 * top. The undo, the close and the focus are the removal toast's own; the
 * cross closes it, and what it held is removed then.
 */
@Component({
    selector: 'app-dashboard-cleared-toast',
    imports: [MatIcon, MatSnackBarLabel],
    template: `
        <mat-icon
            class="cleared-toast__icon"
            svgIcon="check_circle"
            aria-hidden="true"
        />
        <div matSnackBarLabel class="cleared-toast__body">
            <span class="cleared-toast__title">{{ data.message }}</span>
            <span class="cleared-toast__detail">{{ data.detail }}</span>
            <button
                #undo
                type="button"
                class="cleared-toast__undo"
                data-test-id="dashboard-cleared-toast-undo"
                (click)="ref.dismissWithAction()"
            >
                {{ data.undoLabel }}
            </button>
        </div>
        <button
            type="button"
            class="cleared-toast__close"
            data-test-id="dashboard-cleared-toast-close"
            (click)="close()"
            [attr.aria-label]="data.closeLabel"
        >
            <mat-icon svgIcon="close" />
        </button>
    `,
    styleUrl: './dashboard-cleared-toast.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardClearedToastComponent extends SourceRemovalToastComponent {
    override readonly data =
        inject<DashboardClearedToastData>(MAT_SNACK_BAR_DATA);
}
