import {
    Component,
    EventEmitter,
    Output,
    inject,
    input,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { PlaylistFileImportService } from '@iptvnator/playlist/shared/util';
import { injectByteSizeText } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { DragDropFileUploadDirective } from './drag-drop-file-upload.directive';

@Component({
    imports: [DragDropFileUploadDirective, MatIconModule, TranslatePipe],
    selector: 'app-file-upload',
    templateUrl: './file-upload.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrls: ['./file-upload.component.scss'],
})
export class FileUploadComponent {
    private readonly importService = inject(PlaylistFileImportService);

    @Output() imported = new EventEmitter<{ title: string }>();
    @Output() fileRejected = new EventEmitter<string>();
    @Output() closeDialog = new EventEmitter<void>();

    readonly autoImportEpg = input(true);
    readonly selectedFile = signal<File | null>(null);
    readonly isDragging = signal(false);
    readonly isImporting = signal(false);
    /** No other window to drop a file from: only the button is left (4.53). */
    protected readonly isPhoneApp = phoneApp() !== null;
    /** « 1,4 Mo » in French, « 1.4 MB » in English. */
    protected readonly formatSize = injectByteSizeText();

    async openPicker(input: HTMLInputElement): Promise<void> {
        if (this.importService.canImportFromNativeDialog()) {
            await this.importFromNativeDialog();
            return;
        }

        input.value = '';
        input.click();
    }

    onDragStateChange(isDragging: boolean): void {
        this.isDragging.set(isDragging);
    }

    onFilesDropped(files: FileList): void {
        this.setFile(files[0]);
    }

    onPicked(input: HTMLInputElement): void {
        const file = input.files?.[0] as (File & { path?: string }) | undefined;
        const pathOverride = input.dataset['filePathOverride'];

        if (file && !file.path && pathOverride) {
            Object.defineProperty(file, 'path', {
                configurable: true,
                value: pathOverride,
            });
        }

        if (file) {
            this.setFile(file);
        }

        delete input.dataset['filePathOverride'];
        input.value = '';
    }

    clearSelection(): void {
        this.selectedFile.set(null);
    }

    async confirm(): Promise<void> {
        const file = this.selectedFile();
        if (!file || this.isImporting()) return;

        this.isImporting.set(true);
        const result = await this.importService.importFile(
            file,
            this.autoImportEpg()
        );
        this.isImporting.set(false);

        if (result.ok === true) {
            this.imported.emit({ title: result.title });
            return;
        }

        this.selectedFile.set(null);
        this.fileRejected.emit(file.name);
    }

    private setFile(file: File | undefined): void {
        if (!file) return;
        if (!this.importService.isSupportedFile(file)) {
            this.fileRejected.emit(file.name);
            return;
        }
        this.selectedFile.set(file);
    }

    private async importFromNativeDialog(): Promise<void> {
        if (this.isImporting()) return;

        this.isImporting.set(true);
        const result = await this.importService.importFromNativeDialog(
            this.autoImportEpg()
        );
        this.isImporting.set(false);

        if (result.ok === true) {
            this.imported.emit({ title: result.title });
            return;
        }

        if (result.reason !== 'cancelled') {
            // The native dialog does not report a file name.
            this.fileRejected.emit('');
        }
    }
}
