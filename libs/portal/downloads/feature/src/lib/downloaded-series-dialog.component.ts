import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
    downloadsOnPhone,
    injectByteSizeText,
    type DownloadItem,
} from '@iptvnator/services';
import { TranslatePipe } from '@ngx-translate/core';
import type {
    DownloadItemAction,
    DownloadItemActionType,
} from './download-actions';
import type { DownloadSeriesCardViewModel } from './download-library.viewmodel';
import { episodeOwnName } from '@iptvnator/shared/m3u-utils';
import { DialogShellComponent } from '@iptvnator/ui/components';

const EMPTY_PENDING_IDS: ReadonlySet<number> = new Set();

@Component({
    selector: 'app-downloaded-series-dialog',
    standalone: true,
    imports: [
        DialogShellComponent,
        MatButtonModule,
        MatDialogModule,
        MatIconModule,
        MatTooltipModule,
        TranslatePipe,
    ],
    templateUrl: './downloaded-series-dialog.component.html',
    styleUrl: './downloaded-series-dialog.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DownloadedSeriesDialogComponent {
    readonly group = inject<DownloadSeriesCardViewModel>(MAT_DIALOG_DATA);
    readonly members = input<() => readonly DownloadItem[]>(
        () => this.group.members
    );
    readonly pendingIds = input<() => ReadonlySet<number>>(
        () => EMPTY_PENDING_IDS
    );
    readonly itemAction = output<DownloadItemAction>();
    /** No folder, no other player, no recycle bin there. */
    protected readonly onPhone = downloadsOnPhone();
    protected readonly currentMembers = computed(() => this.members()());
    private readonly sizeText = injectByteSizeText();
    private readonly seasonUnknown = computed(
        () =>
            this.group.seasonUnknown ||
            this.currentMembers().some(
                (item) => item.metadataSnapshot?.episode?.seasonUnknown
            )
    );

    protected emitAction(
        type: DownloadItemActionType,
        item: DownloadItem
    ): void {
        if (!this.isPending(item)) {
            this.itemAction.emit({ type, item });
        }
    }

    protected isPending(item: DownloadItem): boolean {
        return this.pendingIds()().has(item.id);
    }

    protected episodeCountKey(count: number): string {
        return count === 1
            ? 'DOWNLOADS.EPISODE_COUNT_ONE'
            : 'DOWNLOADS.EPISODE_COUNT_OTHER';
    }

    protected episodeLabel(item: DownloadItem): string {
        if (
            !Number.isSafeInteger(item.seasonNumber) ||
            (item.seasonNumber ?? -1) < 0 ||
            !Number.isSafeInteger(item.episodeNumber) ||
            (item.episodeNumber ?? -1) < 0
        ) {
            return '';
        }
        return `${this.seasonUnknown() ? '' : `S${String(item.seasonNumber).padStart(2, '0')}`}E${String(
            item.episodeNumber
        ).padStart(2, '0')}`;
    }

    /**
     * « Arrival » beside « S01E01 », by the series sheet's rule: without the
     * series' name nor the code. '' when nothing else is left — the row then
     * says « Épisode 1 ». An episode without its numbers keeps its title.
     */
    protected episodeName(item: DownloadItem): string {
        if (!this.episodeLabel(item)) {
            return item.title;
        }
        return episodeOwnName(
            item.metadataSnapshot?.episode?.title?.trim() || item.title,
            this.group.title,
            this.seasonUnknown() ? null : item.seasonNumber,
            item.episodeNumber
        );
    }

    protected episodeIdentity(item: DownloadItem): string {
        const label = this.episodeLabel(item);
        return label ? `${label} — ${item.title}` : item.title;
    }

    /**
     * « 1,4 Mo » in French, like the library behind this dialog — not
     * IPTVnator's « 1.4 MB », whatever the language.
     */
    protected formatBytes(bytes: number | undefined): string {
        return this.sizeText(bytes);
    }
}
