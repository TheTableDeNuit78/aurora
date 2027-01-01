import { inject, Injectable } from '@angular/core';
import { MatDialog, MatDialogConfig } from '@angular/material/dialog';
import { EMPTY, finalize, Observable } from 'rxjs';
import {
    EpgItemDescriptionComponent,
    EpgItemDialogAction,
    EpgItemDialogData,
} from './epg-item-description/epg-item-description.component';

/**
 * The one open config for the programme dialog. The panel class scopes the
 * dialog's surface overrides, so they never leak into another open dialog.
 */
export const EPG_PROGRAMME_DIALOG_CONFIG = {
    width: '540px',
    maxWidth: 'calc(100vw - 32px)',
    // Less the room of a phone's time, above every dialog (`styles.scss`).
    maxHeight: 'calc(100dvh - 32px - env(safe-area-inset-top, 0px))',
    panelClass: 'epg-programme-dialog-panel',
    // `DIALOG_CLOSES_AT_ONCE` (ui/components, which uses this library).
    exitAnimationDuration: '0ms',
} as const satisfies MatDialogConfig;
/**
 * A sheet with the programmes on either side (a phone: the mobile app, 6.5)
 * stands on its foot, where one of its greatest height, 600px, would stand in
 * the middle of the screen: a longer summary only raises its top, so neither
 * they nor the actions move from one programme to the next.
 */
const STANDS_ON_ITS_FOOT = {
    position: { bottom: 'max(16px, calc(50dvh - 300px))' },
} as const satisfies MatDialogConfig;
const OWNED_PANEL = 'epg-owned-programme-dialog';

/**
 * Opens the shared programme-details dialog and returns the chosen action.
 * Every EPG surface (timeline, list, guide, channel rows) opens it here, so
 * the dialog has the same width wherever it is opened from.
 */
@Injectable({ providedIn: 'root' })
export class EpgProgrammeDialogService {
    private readonly dialog = inject(MatDialog);

    ownedAfterClosed(focused: Element | null): Observable<unknown> | undefined {
        const owner = focused?.closest<HTMLElement>(
            `.${OWNED_PANEL} mat-dialog-container`
        );
        return owner
            ? this.dialog.getDialogById(owner.id)?.afterClosed()
            : undefined;
    }

    open(
        data: EpgItemDialogData,
        signal?: AbortSignal
    ): Observable<EpgItemDialogAction | undefined> {
        if (signal?.aborted) return EMPTY;
        const ref = this.dialog.open<
            EpgItemDescriptionComponent,
            EpgItemDialogData,
            EpgItemDialogAction
        >(EpgItemDescriptionComponent, {
            ...EPG_PROGRAMME_DIALOG_CONFIG,
            ...((data.before || data.after) && STANDS_ON_ITS_FOOT),
            ...(signal && {
                panelClass: [
                    EPG_PROGRAMME_DIALOG_CONFIG.panelClass,
                    OWNED_PANEL,
                ],
            }),
            data,
        });
        if (!signal) return ref.afterClosed();
        const close = () => ref.close();
        signal.addEventListener('abort', close, { once: true });
        return ref
            .afterClosed()
            .pipe(finalize(() => signal.removeEventListener('abort', close)));
    }
}
