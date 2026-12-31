import {
    ChangeDetectionStrategy,
    Component,
    inject,
    input,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { M3uPlaylistsShownService } from '@iptvnator/m3u-state';

export type PlaylistDropRejection =
    | 'unsupported'
    | 'empty'
    | 'read-error'
    // 3B-SAUVEGARDE-FICHIER: a .json that is no Aurora backup, or one the
    // restore could not take back.
    | 'not-backup'
    | 'restore-failed';

export type PlaylistDropOverlayState =
    | { kind: 'idle' }
    | { kind: 'dragging'; backup?: boolean }
    | { kind: 'restoring' }
    | { kind: 'rejected'; reason: PlaylistDropRejection };

const REJECTION_TITLES: Record<PlaylistDropRejection, string> = {
    unsupported: 'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_UNSUPPORTED',
    empty: 'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_EMPTY',
    'read-error': 'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_READ_ERROR',
    'not-backup': 'WORKSPACE.SHELL.DROP_BACKUP_REJECTED_NOT_BACKUP',
    'restore-failed': 'WORKSPACE.SHELL.DROP_BACKUP_REJECTED_FAILED',
};

@Component({
    selector: 'app-playlist-drop-overlay',
    templateUrl: './playlist-drop-overlay.component.html',
    styleUrl: './playlist-drop-overlay.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIcon, TranslatePipe],
    host: {
        '[class.is-visible]': 'isVisible()',
        '[attr.aria-hidden]': '!isVisible()',
    },
})
export class PlaylistDropOverlayComponent {
    readonly state = input<PlaylistDropOverlayState>({ kind: 'idle' });
    /**
     * Hidden (#3309), the card names the backup alone; a playlist dropped is
     * still added, and shows all of M3U.
     */
    private readonly m3uShown = inject(M3uPlaylistsShownService).shown;

    readonly isVisible = (): boolean => this.state().kind !== 'idle';

    readonly isRejected = (): boolean => this.state().kind === 'rejected';

    readonly titleKey = (): string => {
        const current = this.state();
        switch (current.kind) {
            case 'idle':
                return '';
            case 'dragging':
                return current.backup || !this.m3uShown()
                    ? 'WORKSPACE.SHELL.DROP_BACKUP_TITLE'
                    : 'WORKSPACE.SHELL.DROP_OVERLAY_TITLE';
            case 'restoring':
                return 'WORKSPACE.SHELL.DROP_BACKUP_RESTORING';
            case 'rejected':
                return REJECTION_TITLES[current.reason];
        }
    };

    readonly bodyKey = (): string => {
        const current = this.state();
        switch (current.kind) {
            case 'idle':
                return '';
            case 'dragging':
                return current.backup || !this.m3uShown()
                    ? 'WORKSPACE.SHELL.DROP_BACKUP_BODY'
                    : 'WORKSPACE.SHELL.DROP_OVERLAY_BODY';
            case 'restoring':
                return 'WORKSPACE.SHELL.DROP_BACKUP_RESTORING_BODY';
            case 'rejected':
                return current.reason === 'not-backup' ||
                    current.reason === 'restore-failed' ||
                    !this.m3uShown()
                    ? 'WORKSPACE.SHELL.DROP_BACKUP_REJECTED_BODY'
                    : 'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_BODY';
        }
    };
}
