import { inject, Injectable } from '@angular/core';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { DIALOG_CLOSES_AT_ONCE } from '../dialog-shell/dialog-size';
import { TrailerDialogState } from './trailer-dialog-state';
import {
    TrailerDialogComponent,
    type TrailerDialogData,
} from './trailer-dialog.component';
import { TrailerFrameAhead } from './trailer-frame-ahead';
import { youtubeSearchUrl } from './trailer-refusal';

export const TRAILER_DIALOG_PANEL_CLASS = 'app-trailer-dialog-panel';

/** What a sheet knows of its title's trailer when « Bande-annonce » is pressed. */
export interface SheetTrailer {
    /** See `youtubeEmbedUrl`; null when nobody gave the title a trailer. */
    readonly embedUrl: string | null;
    /** The title as the sheet writes it. */
    readonly title: string;
    /** The year beside it, which tells two titles apart on YouTube. */
    readonly year?: string | null;
}

/** Opens the trailer modal at one width for every details page. */
@Injectable({ providedIn: 'root' })
export class TrailerDialogService {
    private readonly dialog = inject(MatDialog);
    private readonly state = inject(TrailerDialogState);
    private readonly ahead = inject(TrailerFrameAhead);
    private readonly translate = inject(TranslateService);

    /**
     * The pointer rests on the button: a known trailer's player loads, without
     * playing.
     */
    prepare({ embedUrl, title }: SheetTrailer): void {
        if (embedUrl) this.ahead.prepare(embedUrl, title);
    }

    /**
     * 3.57 (Hugo, 23 Dec 2026 at 13:46: « si on peut avoir un bouton bande
     * annonce oui »): every sheet has the button. A known trailer plays here;
     * without one, YouTube looks for it — its app on the phone, the browser
     * elsewhere (Electron hands a new window to the PC's own).
     */
    show({ embedUrl, title, year }: SheetTrailer): void {
        if (embedUrl) {
            this.open({ embedUrl, title });
            return;
        }
        const url = youtubeSearchUrl(
            [title, year, this.translate.instant('PORTALS.DETAIL.TRAILER')]
                .filter(Boolean)
                .join(' ')
        );
        const app = phoneApp();
        if (app) {
            app.tell('openLink', url);
        } else {
            window.open(url, '_blank', 'noopener');
        }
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
