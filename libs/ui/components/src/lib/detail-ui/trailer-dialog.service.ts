import { inject, Injectable } from '@angular/core';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { DIALOG_CLOSES_AT_ONCE } from '../dialog-shell/dialog-size';
import { TrailerDialogState } from './trailer-dialog-state';
import {
    TrailerDialogComponent,
    type TrailerDialogData,
} from './trailer-dialog.component';
import { TrailerFrameAhead } from './trailer-frame-ahead';

export const TRAILER_DIALOG_PANEL_CLASS = 'app-trailer-dialog-panel';

/** Opens the trailer modal at one width for every details page. */
@Injectable({ providedIn: 'root' })
export class TrailerDialogService {
    private readonly dialog = inject(MatDialog);
    private readonly state = inject(TrailerDialogState);
    private readonly ahead = inject(TrailerFrameAhead);

    /** The pointer rests on the button: the player loads, without playing. */
    prepare({ embedUrl, title }: TrailerDialogData): void {
        this.ahead.prepare(embedUrl, title);
    }

    open(data: TrailerDialogData): MatDialogRef<TrailerDialogComponent> {
        const ref = this.dialog.open(TrailerDialogComponent, {
            ...DIALOG_CLOSES_AT_ONCE,
            data,
            width: 'min(880px, calc(100vw - 48px))',
            maxWidth: '880px',
            autoFocus: 'dialog',
            panelClass: TRAILER_DIALOG_PANEL_CLASS,
        });
        this.state.opened();
        ref.afterClosed().subscribe(() => this.state.closed());
        return ref;
    }
}
