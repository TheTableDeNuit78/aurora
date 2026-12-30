import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButton } from '@angular/material/button';
import {
    MAT_DIALOG_DATA,
    MatDialogContent,
    MatDialogRef,
    MatDialogTitle,
} from '@angular/material/dialog';
import type { OtherPlayer } from '@iptvnator/shared/interfaces';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * Which player opens the film, when this PC has several (Hugo, 29 Dec 2026 at
 * 16:27: « je choisis »). Closes with the player; Escape or a click outside
 * gives none.
 */
@Component({
    selector: 'app-other-player-choice',
    imports: [MatButton, MatDialogContent, MatDialogTitle, TranslatePipe],
    template: `
        <h2 mat-dialog-title>
            {{ 'PORTALS.DETAIL.OTHER_PLAYER_CHOICE' | translate }}
        </h2>
        <mat-dialog-content class="other-player-choice">
            @for (player of players; track player.id) {
                <button
                    mat-stroked-button
                    type="button"
                    [attr.data-testid]="'other-player-' + player.id"
                    (click)="ref.close(player)"
                >
                    {{ player.name }}
                </button>
            }
        </mat-dialog-content>
    `,
    styles: `
        .other-player-choice {
            display: grid;
            gap: 8px;
            min-width: 240px;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OtherPlayerChoiceComponent {
    readonly players = inject<readonly OtherPlayer[]>(MAT_DIALOG_DATA);
    readonly ref =
        inject<MatDialogRef<OtherPlayerChoiceComponent, OtherPlayer>>(
            MatDialogRef
        );
}
