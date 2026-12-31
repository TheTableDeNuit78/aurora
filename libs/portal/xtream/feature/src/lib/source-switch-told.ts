import type { MatSnackBar } from '@angular/material/snack-bar';
import type { TranslateService } from '@ngx-translate/core';
import type { VodMultiSourceSwitchNotice } from './vod-details/vod-multi-source-notice';

/**
 * What a film or an episode says when another copy took over by itself, with
 * its « Annuler »: never a silent switch.
 */
export function tellSourceSwitch(
    snackBar: MatSnackBar,
    translate: TranslateService,
    notice: VodMultiSourceSwitchNotice,
    undo: () => void
): void {
    snackBar
        .open(
            (notice.sameAccount
                ? translate.instant('PORTALS.MULTI_SOURCE.SWITCHED_VERSION')
                : translate.instant('PORTALS.MULTI_SOURCE.SWITCHED_TO', {
                      playlist: notice.playlistName,
                  })) +
                (notice.version ? ` (${notice.version})` : '') +
                (notice.audioMayDiffer
                    ? ` — ${translate.instant(
                          'PORTALS.MULTI_SOURCE.SWITCH_AUDIO_WARNING'
                      )}`
                    : ''),
            translate.instant('PORTALS.MULTI_SOURCE.UNDO'),
            { duration: 10000 }
        )
        .onAction()
        .subscribe(undo);
}
