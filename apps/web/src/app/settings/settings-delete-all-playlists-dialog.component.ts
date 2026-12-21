import {
    Component,
    computed,
    inject,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import {
    DialogFooterDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';
import { PlaylistStorageBackend } from '@iptvnator/services';

export interface SettingsDeleteAllPlaylistsDialogData {
    summary: {
        total: number;
        m3u: number;
        xtream: number;
        stalker: number;
    };
}

type SettingsDeleteSummaryItem = {
    count: number;
    id: 'm3u' | 'xtream' | 'stalker';
    labelKey: string;
};

@Component({
    selector: 'app-settings-delete-all-playlists-dialog',
    templateUrl: './settings-delete-all-playlists-dialog.component.html',
    styleUrls: ['./settings-delete-all-playlists-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatButtonModule,
        MatDialogModule,
        TranslateModule,
    ],
})
export class SettingsDeleteAllPlaylistsDialogComponent {
    readonly sharedLibrary = inject(PlaylistStorageBackend).kind() === 'server';
    readonly dialogData =
        inject<SettingsDeleteAllPlaylistsDialogData>(MAT_DIALOG_DATA);
    /**
     * One source: the box speaks of « la seule source » and « cette source »,
     * never « les 1 sources », « toutes les sources » or « ces sources ».
     */
    private readonly single = this.dialogData.summary.total === 1;
    readonly titleKey = this.single
        ? 'SETTINGS.REMOVE_DIALOG.TITLE_ONE'
        : 'SETTINGS.REMOVE_DIALOG.TITLE';
    readonly messageKey = this.single
        ? 'SETTINGS.REMOVE_DIALOG.MESSAGE_ONE'
        : 'SETTINGS.REMOVE_DIALOG.MESSAGE';

    /** The kinds he has: « M3U 0 » tells nothing. */
    readonly summaryItems = computed<SettingsDeleteSummaryItem[]>(() => {
        const { m3u, xtream, stalker } = this.dialogData.summary;
        const kinds: SettingsDeleteSummaryItem[] = [
            { id: 'm3u', count: m3u, labelKey: 'HOME.PLAYLIST_TYPES.M3U' },
            {
                id: 'xtream',
                count: xtream,
                labelKey: 'HOME.PLAYLIST_TYPES.XTREAM',
            },
            {
                id: 'stalker',
                count: stalker,
                labelKey: 'HOME.PLAYLIST_TYPES.STALKER',
            },
        ];
        return kinds.filter((kind) => kind.count > 0);
    });

    readonly consequenceKeys = [
        this.single
            ? 'SETTINGS.REMOVE_DIALOG.CONSEQUENCE_FAVORITES_ONE'
            : 'SETTINGS.REMOVE_DIALOG.CONSEQUENCE_FAVORITES',
        'SETTINGS.REMOVE_DIALOG.CONSEQUENCE_RECENTLY_VIEWED',
        'SETTINGS.REMOVE_DIALOG.CONSEQUENCE_PLAYBACK',
        this.single
            ? 'SETTINGS.REMOVE_DIALOG.CONSEQUENCE_DOWNLOADS_ONE'
            : 'SETTINGS.REMOVE_DIALOG.CONSEQUENCE_DOWNLOADS',
        'SETTINGS.REMOVE_DIALOG.CONSEQUENCE_XTREAM_CACHE',
    ] as const;
}
