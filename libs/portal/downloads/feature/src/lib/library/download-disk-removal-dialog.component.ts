import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import {
    DialogFooterDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';
import { TranslatePipe } from '@ngx-translate/core';
import type { DiskRemovalDialogData } from './download-disk-removal';

/**
 * The confirmation of « Retirer du disque » (C66 3 B, Hugo: « une
 * confirmation qui les liste avec leur taille »): each chosen file and its
 * size, what it frees, and that nothing goes to the Recycle Bin. Closes with
 * `true` on « Retirer du disque »; Cancel, Escape and the backdrop delete
 * nothing.
 */
@Component({
    selector: 'app-download-disk-removal-dialog',
    standalone: true,
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatButtonModule,
        MatDialogModule,
        TranslatePipe,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <app-dialog-shell
            iconTone="warn"
            [heading]="
                (data.files.length === 1
                    ? 'DOWNLOADS.LIBRARY.DISK_DIALOG.TITLE_ONE'
                    : 'DOWNLOADS.LIBRARY.DISK_DIALOG.TITLE_OTHER'
                ) | translate: { count: data.files.length }
            "
        >
            <p class="disk-removal__message">
                {{ 'DOWNLOADS.LIBRARY.DISK_DIALOG.MESSAGE' | translate }}
            </p>
            <ul class="disk-removal__files" data-test-id="disk-removal-files">
                @for (file of data.files; track $index) {
                    <li
                        class="disk-removal__file"
                        data-test-id="disk-removal-file"
                    >
                        <span class="disk-removal__title">{{
                            file.title
                        }}</span>
                        <span class="disk-removal__size">{{ file.size }}</span>
                    </li>
                }
            </ul>
            <p class="disk-removal__total" data-test-id="disk-removal-total">
                {{
                    'DOWNLOADS.LIBRARY.DISK_DIALOG.TOTAL'
                        | translate: { size: data.total }
                }}
            </p>
            <div appDialogFooter>
                <button mat-button mat-dialog-close cdkFocusInitial>
                    {{ 'CANCEL' | translate }}
                </button>
                <button
                    mat-flat-button
                    class="app-destructive-button"
                    data-test-id="disk-removal-confirm"
                    [mat-dialog-close]="true"
                >
                    {{ 'DOWNLOADS.LIBRARY.DISK_DIALOG.CONFIRM' | translate }}
                </button>
            </div>
        </app-dialog-shell>
    `,
    styles: `
        .disk-removal__message {
            margin: 0 0 12px;
        }
        .disk-removal__files {
            margin: 0;
            padding: 0;
            list-style: none;
            max-height: 240px;
            overflow-y: auto;
            border-top: 1px solid rgba(238, 238, 242, 0.08);
        }
        .disk-removal__file {
            display: flex;
            gap: 16px;
            justify-content: space-between;
            padding: 8px 0;
            border-bottom: 1px solid rgba(238, 238, 242, 0.08);
        }
        .disk-removal__title {
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .disk-removal__size {
            flex: none;
            color: #9494a4;
            font-variant-numeric: tabular-nums;
        }
        .disk-removal__total {
            margin: 12px 0 0;
            font-weight: 600;
            text-align: right;
        }
    `,
})
export class DownloadDiskRemovalDialogComponent {
    protected readonly data = inject<DiskRemovalDialogData>(MAT_DIALOG_DATA);
}
