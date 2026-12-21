import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import {
    PlaylistType,
    WelcomeAccountComponent,
} from '@iptvnator/playlist/shared/ui';
import { DialogShellComponent } from '@iptvnator/ui/components';

/**
 * « Ajouter un compte » (3R-AJOUTER-COMPTE-NOTRE-ECRAN-F5). Hugo, 19 Dec 2026
 * at 01:17: « On n'avait pas créé un écran, nous? » — the welcome of the first
 * launch, the same one, in a box: its checks while typed, its Xtream account
 * or M3U list, its landing on the Accueil. The box closes once the account is
 * sent. A Stalker portal or a file on this PC closes it with that kind: the
 * caller opens IPTVnator's dialog on it.
 */
@Component({
    selector: 'app-add-account',
    imports: [DialogShellComponent, TranslatePipe, WelcomeAccountComponent],
    template: `
        <app-dialog-shell
            [heading]="'WORKSPACE.SOURCES.ACCOUNT.ADD' | translate"
        >
            <app-welcome-account
                [inDialog]="true"
                (accountAdded)="close()"
                (addPlaylistClicked)="close($event)"
            />
        </app-dialog-shell>
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddAccountDialogComponent {
    private readonly dialogRef =
        inject<MatDialogRef<AddAccountDialogComponent, PlaylistType>>(
            MatDialogRef
        );

    close(type?: PlaylistType): void {
        this.dialogRef.close(type);
    }
}
