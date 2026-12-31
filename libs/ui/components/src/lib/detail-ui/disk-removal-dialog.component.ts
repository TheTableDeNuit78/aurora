import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { downloadsOnPhone } from '@iptvnator/services';
import type { ElectronDownloadFileRemovalMode } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { DialogShellComponent } from '../dialog-shell/dialog-shell.component';
import { DialogFooterDirective } from '../dialog-shell/dialog-shell.directives';

export interface DiskRemovalDialogData {
    /** The film's title, as its sheet shows it. */
    readonly title: string;
    /** The file on the disk, shown small under the question. */
    readonly path: string;
}

/** What the dialog closes with: a mode, or nothing for a cancel. */
export type DiskRemovalDialogResult =
    ElectronDownloadFileRemovalMode | undefined;

/**
 * The sheet's « Supprimer du disque » (S2-15, C118 F5, Hugo: « au choix
 * corbeille ou définitif »). The old Aurora asked « Supprimer « X » du
 * disque ? Le fichier ira à la corbeille. » with one button
 * (MovieDetailPage.tsx:372); here the recycle bin stays the main button, and
 * erasing for good is offered beside it, in red. Cancel holds the first focus:
 * an Enter pressed by habit takes nothing off the disk. The phone app has no
 * recycle bin, and its films no place he knows: the question alone.
 */
@Component({
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatButtonModule,
        MatDialogModule,
        TranslateModule,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <app-dialog-shell
            [heading]="'PORTALS.DETAIL.DISK.DIALOG_TITLE' | translate"
            iconTone="warn"
        >
            <p class="disk-removal__question">
                {{
                    'PORTALS.DETAIL.DISK.DIALOG_MESSAGE'
                        | translate: { title: data.title }
                }}
            </p>
            @if (!onPhone) {
                <p class="disk-removal__path" data-test-id="disk-removal-path">
                    {{ data.path }}
                </p>
                <p class="disk-removal__hint">
                    {{ 'PORTALS.DETAIL.DISK.DIALOG_HINT' | translate }}
                </p>
            }
            <div appDialogFooter>
                <button
                    mat-button
                    mat-dialog-close
                    cdkFocusInitial
                    data-test-id="disk-removal-cancel"
                >
                    {{ 'CANCEL' | translate }}
                </button>
                <button
                    mat-button
                    class="app-destructive-button"
                    data-test-id="disk-removal-permanent"
                    [mat-dialog-close]="'permanent'"
                >
                    {{ 'PORTALS.DETAIL.DISK.PERMANENT' | translate }}
                </button>
                @if (!onPhone) {
                    <button
                        mat-flat-button
                        data-test-id="disk-removal-trash"
                        [mat-dialog-close]="'trash'"
                    >
                        {{ 'PORTALS.DETAIL.DISK.TRASH' | translate }}
                    </button>
                }
            </div>
        </app-dialog-shell>
    `,
    styles: `
        .disk-removal__question {
            margin: 0;
        }

        .disk-removal__path {
            margin: 6px 0 0;
            color: var(--text-secondary, #9494a4);
            font-size: 12px;
            line-height: 1.4;
            overflow-wrap: anywhere;
        }

        .disk-removal__hint {
            margin: 12px 0 0;
            color: var(--text-secondary, #9494a4);
            font-size: 13px;
        }
    `,
})
export class DiskRemovalDialogComponent {
    readonly data = inject<DiskRemovalDialogData>(MAT_DIALOG_DATA);
    /** No folder, no other player, no recycle bin there. */
    protected readonly onPhone = downloadsOnPhone();
}
