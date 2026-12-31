import { inject, Injectable } from '@angular/core';
import { MatSnackBar, MatSnackBarConfig } from '@angular/material/snack-bar';
import { SettingsStorageFailure } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';

@Injectable()
export class SettingsSnackbarService {
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);

    open(message: string, config: MatSnackBarConfig = {}): void {
        this.snackBar.open(message, undefined, {
            duration: 2000,
            horizontalPosition: 'center',
            verticalPosition: 'bottom',
            panelClass: ['settings-snackbar'],
            ...config,
        });
    }

    /**
     * C414 A: the save switched "Show French content only" and showed the
     * hidden categories it now keeps; « Annuler » hides them again.
     */
    languageSwitchShown(count: number, undo: () => void): void {
        this.snackBar
            .open(
                this.translate.instant(
                    count === 1
                        ? 'SETTINGS.FRENCH_SWITCH_SHOWN_ONE'
                        : 'SETTINGS.FRENCH_SWITCH_SHOWN_MANY',
                    { count }
                ),
                this.translate.instant('SETTINGS.FRENCH_SWITCH_UNDO'),
                {
                    duration: 8000,
                    horizontalPosition: 'center',
                    verticalPosition: 'bottom',
                    panelClass: ['settings-snackbar'],
                }
            )
            .onAction()
            .subscribe(undo);
    }

    languageSwitchUndoFailed(): void {
        this.error(
            this.translate.instant('SETTINGS.FRENCH_SWITCH_UNDO_FAILED'),
            this.translate.instant('CLOSE')
        );
    }

    /**
     * 3R-FR-SEUL-TELEPHONE-F5: the phone's PC did not write the switch. In
     * the phone app the lists are its own, no PC to blame (4.53).
     */
    languageSwitchPcAway(): void {
        this.error(
            this.translate.instant(
                phoneApp()
                    ? 'SETTINGS.FRENCH_SWITCH_NOT_SHOWN'
                    : 'SETTINGS.FRENCH_SWITCH_PC_AWAY'
            ),
            this.translate.instant('CLOSE')
        );
    }

    runtimeUpdateFailure(messageKey: string): void {
        this.open(this.translate.instant(messageKey), { duration: 10000 });
    }

    /**
     * Failures need more reading time than the 2s confirmation toast, and a
     * dismiss action so the message can stay up until it is acknowledged.
     */
    error(message: string, dismissLabel: string): void {
        this.snackBar.open(message, dismissLabel, {
            duration: 10000,
            horizontalPosition: 'center',
            verticalPosition: 'bottom',
            panelClass: ['settings-snackbar', 'settings-snackbar--error'],
        });
    }

    /**
     * Reports a failed settings read/write. Both mean the same thing to the
     * user — what is on screen will not survive a restart — so they get a
     * dismissible warning instead of the silent fallback to defaults.
     */
    storageFailure(failure: SettingsStorageFailure): void {
        this.error(
            this.translate.instant(
                failure === 'save'
                    ? 'SETTINGS.SETTINGS_SAVE_FAILED'
                    : 'SETTINGS.SETTINGS_LOAD_FAILED'
            ),
            this.translate.instant('CLOSE')
        );
    }
}
