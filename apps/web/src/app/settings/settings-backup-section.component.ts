import {
    afterNextRender,
    Component,
    effect,
    ElementRef,
    inject,
    Injector,
    input,
    output,
    viewChild,
    ViewEncapsulation,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslateModule } from '@ngx-translate/core';
import { phoneApp, SOURCE_TYPE_ICONS } from '@iptvnator/shared/interfaces';
import type { PlaylistBackupImportSummary } from '@iptvnator/services/playlist-backup';
import { touchPhone } from '@iptvnator/workspace/shell/util';
import { SettingsPlaylistDeleteSummary } from './settings.models';
import { SettingChangedDirective } from './setting-changed.directive';
import { SettingsFirebaseBackupComponent } from './settings-firebase-backup.component';
import { SettingsFirebasePhoneComponent } from './settings-firebase-phone.component';
import { SettingsLostPhoneComponent } from './settings-lost-phone.component';

/**
 * Backup & data: import/export plus the one destructive reset action, which
 * used to be a page of its own.
 */
@Component({
    selector: 'app-settings-backup-section',
    imports: [
        SettingChangedDirective,
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
        TranslateModule,
        SettingsFirebaseBackupComponent,
        SettingsFirebasePhoneComponent,
        SettingsLostPhoneComponent,
    ],
    templateUrl: './settings-backup-section.component.html',
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrls: ['./settings-backup-section.component.scss'],
})
export class SettingsBackupSectionComponent {
    readonly sourceIcons = SOURCE_TYPE_ICONS;
    readonly isPhoneApp = phoneApp() !== null;
    /** A phone held upright: no « remove all » there (C395 c). */
    readonly phone = touchPhone();
    readonly unavailable = input(false);
    readonly isRemovingAllPlaylists = input(false);
    readonly isExportingData = input(false);
    readonly supportsExport = input(true);
    readonly isImportingData = input(false);
    readonly isBackupBusy = input(false);
    readonly importSummary = input<PlaylistBackupImportSummary | null>(null);
    readonly importFailed = input(false);
    readonly canRemoveAllPlaylists = input(false);
    readonly playlistDeleteSummary =
        input.required<SettingsPlaylistDeleteSummary>();
    readonly removeAllProgressLabel = input<string | null>(null);
    /**
     * 3R-SAUVEGARDE-DOSSIER-CHOISIR: the restored backup's download folder, offered
     * under the summary only when it exists on this PC and differs from the current one.
     */
    readonly downloadFolderOffer = input<string | null>(null);
    /** The folder picked from that offer: the summary then says downloads go there. */
    readonly downloadFolderChosen = input<string | null>(null);
    /** The native folder dialog is open: « Choose this folder » is disabled and aria-busy. */
    readonly isChoosingDownloadFolder = input(false);

    readonly importData = output<void>();
    readonly exportData = output<void>();
    readonly removeAll = output<void>();
    /** « Choose this folder » clicked: open the native dialog on the offered folder. */
    readonly chooseDownloadFolder = output<void>();

    private readonly injector = inject(Injector);
    /** Read as an element: on a `mat-flat-button`, the reference alone is the MatButton. */
    private readonly importButton = viewChild('importButton', {
        read: ElementRef<HTMLButtonElement>,
    });
    /**
     * « Choose this folder » was clicked in this view (not a choice made
     * before it was created); kept after a cancelled or failed dialog: only
     * a click leads to a choice.
     */
    private choiceStarted = false;

    constructor() {
        effect(() => {
            if (this.downloadFolderChosen() === null || !this.choiceStarted)
                return;
            this.choiceStarted = false;
            afterNextRender(
                () => {
                    // The focused « Choose this folder » button left the DOM.
                    if (document.activeElement === document.body) {
                        this.importButton()?.nativeElement.focus();
                    }
                },
                { injector: this.injector }
            );
        });
    }

    onChooseDownloadFolder(): void {
        this.choiceStarted = true;
        this.chooseDownloadFolder.emit();
    }
}
