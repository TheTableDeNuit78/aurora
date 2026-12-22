import {
    ChangeDetectionStrategy,
    Component,
    inject,
    type Signal,
} from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import {
    MAT_SNACK_BAR_DATA,
    MatSnackBarAction,
    MatSnackBarActions,
    MatSnackBarLabel,
    MatSnackBarRef,
} from '@angular/material/snack-bar';

export interface XtreamNewTitlesToastData {
    /** « 3 nouveaux films, 1 nouvelle série »: a later pass adds to it. */
    readonly text: Signal<string>;
    readonly viewLabel: string;
    readonly closeLabel: string;
    /** The cross: Hugo closed it. */
    readonly close: () => void;
}

/**
 * 3R-NOUVEAUTES-MESSAGE-RESTE (C369 2 B; Hugo, 5 Dec 2026 at 19:51: « go »):
 * the new titles' toast stays until Hugo clicks « Voir » (it opens what it
 * says, and goes) or the cross (it goes). Material's own toast as before —
 * its words, « Voir » — with the cross beside it; its words follow the passes
 * that add titles while it shows. Loaded with its first toast only
 * (`xtream-new-titles-notice.ts`), never on the startup path.
 */
@Component({
    selector: 'app-xtream-new-titles-toast',
    imports: [
        MatButton,
        MatIcon,
        MatIconButton,
        MatSnackBarAction,
        MatSnackBarActions,
        MatSnackBarLabel,
    ],
    template: `
        <span matSnackBarLabel data-test-id="xtream-new-titles-toast">{{
            data.text()
        }}</span>
        <span matSnackBarActions>
            <button
                mat-button
                matSnackBarAction
                type="button"
                data-test-id="xtream-new-titles-toast-view"
                (click)="ref.dismissWithAction()"
            >
                {{ data.viewLabel }}
            </button>
            <button
                mat-icon-button
                type="button"
                class="xtream-new-titles-toast__close"
                data-test-id="xtream-new-titles-toast-close"
                (click)="data.close()"
                [attr.aria-label]="data.closeLabel"
            >
                <mat-icon svgIcon="close" />
            </button>
        </span>
    `,
    styles: `
        :host {
            display: flex;
            align-items: center;
        }

        .xtream-new-titles-toast__close {
            color: var(--mat-snack-bar-supporting-text-color, inherit);
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class XtreamNewTitlesToastComponent {
    readonly data = inject<XtreamNewTitlesToastData>(MAT_SNACK_BAR_DATA);
    readonly ref =
        inject<MatSnackBarRef<XtreamNewTitlesToastComponent>>(MatSnackBarRef);
}
