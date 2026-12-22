import { DragDropModule } from '@angular/cdk/drag-drop';
import { DatePipe, NgStyle } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgProgrammeDialogService, getProgramTimeMs } from '@iptvnator/ui/epg';
import {
    channelNameWithoutFrames,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import { SettingsStore } from '@iptvnator/services';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import { channelInitials } from './channel-initials.util';

@Component({
    selector: 'app-channel-list-item',
    styleUrls: ['./channel-list-item.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './channel-list-item.component.html',
    imports: [
        DatePipe,
        DragDropModule,
        MatIcon,
        MatIconButton,
        MatProgressSpinnerModule,
        MatTooltip,
        NgStyle,
        TranslatePipe,
    ],
})
export class ChannelListItemComponent {
    private readonly programmeDialog = inject(EpgProgrammeDialogService);
    private readonly logoFailed = signal(false);
    private readonly settingsStore = inject(SettingsStore);
    readonly epgOffsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes;

    readonly isDraggable = input(false);
    readonly logo = input<string | null | undefined>('');
    readonly name = input('');
    readonly disabled = input(false);
    /**
     * C201 a (Hugo, 29 Nov 2026 at 18:05: « je veux pas qu'il apparaisse après
     * le retour. Je veux, si c'est possible, qu'il apparaisse direct »): a
     * channel that answers without a picture carries Direct's ⚠ here too, the
     * moment it is marked, as on its tile — its logo dimmed, the ⚠ on it.
     */
    readonly muted = input(false);
    /**
     * 3R-T1, C232 a′: a channel not asked of late carries a grey hourglass in
     * the ⚠'s place, as on its tile, until the checker has asked it.
     */
    readonly unchecked = input(false);
    /**
     * 3R-CASE-ROND-SONDE (Hugo, 5 Dec 2026 at 02:48: « oui »): the channel
     * clicked is still starting — the account's place asked, then its first
     * picture awaited (the provider may still count our own probe for ~11 s).
     * Its tile has left the screen once the player opens, so the row says it
     * too: a spinner on its logo, as on the tile, after 300 ms.
     */
    readonly starting = input(false);
    readonly statusLabel = input('');
    /** The name without its frames (idea 7, C104 A: « FR - TF1 FHD ◉ »). */
    private readonly shownName = computed(() =>
        channelNameWithoutFrames(this.name())
    );
    readonly displayName = computed(() =>
        applyChannelNameStrip(
            this.shownName(),
            this.settingsStore.stripCountryPrefix?.()
        )
    );
    /** The logo slot's letters when the channel has no picture (TF1, DA1). */
    readonly initials = computed(() => channelInitials(this.shownName()));
    readonly showFavoriteButton = input(false);
    readonly showAuxActionButton = input(false);
    readonly showProgramInfoButton = input(true);
    readonly showDetailsContextMenu = input(false);
    readonly isFavorite = input(false);
    readonly selected = input(false);
    readonly showEpg = input(true);
    /** Shows the provider catch-up (archive) badge next to the channel name */
    readonly catchupAvailable = input(false);
    /** Archive window in days for the badge tooltip; 0 hides the day count */
    readonly catchupDays = input(0);
    readonly catchupLabelKey = computed(() =>
        this.catchupDays() > 0
            ? 'CHANNELS.CATCHUP_AVAILABLE_DAYS'
            : 'CHANNELS.CATCHUP_AVAILABLE'
    );
    readonly epgProgram = input<EpgProgram | null | undefined>();
    /** Progress percentage pre-computed by parent for performance */
    readonly progressPercentage = input(0);
    readonly auxActionIcon = input('delete');
    readonly auxActionTooltip = input('');

    readonly clicked = output<void>();
    /** Pointer double click; consumers retain their existing preference gate. */
    readonly activated = output<void>();
    /** Explicit keyboard playback, independent of the pointer double-click preference. */
    readonly keyboardActivated = output<void>();
    readonly favoriteToggled = output<MouseEvent>();
    readonly auxActionClicked = output<MouseEvent>();
    readonly contextMenuRequested = output<MouseEvent>();

    constructor() {
        effect(() => {
            this.logo();
            this.logoFailed.set(false);
        });
    }

    /**
     * Opens the dialog with details about the current EPG program
     * @param program EPG program to show details for
     * @param event Mouse event to stop propagation
     */
    showProgramDescription(program: EpgProgram, event: MouseEvent): void {
        event.stopPropagation();
        this.programmeDialog.open(program);
    }

    /** Guarded click for the reserved (possibly still empty) info slot. */
    onProgramInfoClick(event: MouseEvent): void {
        const program = this.epgProgram();
        if (!program) {
            event.stopPropagation();
            return;
        }

        this.showProgramDescription(program, event);
    }

    /** Programme boundary in display time (raw time + the EPG display offset). */
    programDisplayMs(value: string, timestamp?: number | null): number {
        return getProgramTimeMs(value, timestamp, this.epgOffsetMinutes());
    }

    onFavoriteClick(event: MouseEvent): void {
        event.stopPropagation();
        this.favoriteToggled.emit(event);
    }

    onAuxActionClick(event: MouseEvent): void {
        event.stopPropagation();
        this.auxActionClicked.emit(event);
    }

    onClick(event?: MouseEvent): void {
        if (this.disabled()) return;
        if ((event?.detail ?? 1) > 1) {
            return;
        }

        if (event?.detail === 0) {
            this.keyboardActivated.emit();
        } else {
            this.clicked.emit();
        }
    }

    onDoubleClick(): void {
        if (this.disabled()) return;
        this.activated.emit();
    }

    onContextMenu(event: MouseEvent): void {
        if (!this.showDetailsContextMenu()) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        this.contextMenuRequested.emit(event);
    }

    showLogoFallback(): boolean {
        return !this.logo() || this.logoFailed();
    }

    onLogoError(event: Event): void {
        this.logoFailed.set(true);
        (event.target as HTMLImageElement | null)?.style.setProperty(
            'display',
            'none'
        );
    }
}
