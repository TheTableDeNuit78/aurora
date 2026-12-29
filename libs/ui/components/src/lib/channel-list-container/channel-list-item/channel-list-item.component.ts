import { DragDropModule } from '@angular/cdk/drag-drop';
import { DatePipe, NgStyle } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    linkedSignal,
    output,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { LogoLoadedDirective } from '@iptvnator/pipes';
import { EpgProgrammeDialogService, getProgramTimeMs } from '@iptvnator/ui/epg';
import {
    channelNameWithoutFrames,
    channelNameWithoutQuality,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import { NetworkAbsences, SettingsStore } from '@iptvnator/services';
import {
    applyChannelNameStrip,
    channelInitials,
} from '@iptvnator/shared/m3u-utils';

@Component({
    selector: 'app-channel-list-item',
    styleUrls: ['./channel-list-item.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './channel-list-item.component.html',
    imports: [
        DatePipe,
        DragDropModule,
        LogoLoadedDirective,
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
    private readonly settingsStore = inject(SettingsStore);
    readonly epgOffsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes;

    readonly isDraggable = input(false);
    readonly logo = input<string | null | undefined>('');
    private readonly absences = inject(NetworkAbsences);
    /**
     * This address failed; another one starts afresh, and this one too once a
     * missing network is back.
     */
    readonly logoFailed = linkedSignal({
        source: () => `${this.absences.rounds()} ${this.logo() ?? ''}`,
        computation: () => false,
    });
    /**
     * The logo's address, or none (it failed too: its picture goes, to be
     * asked again by another): the template tracks its picture by it.
     */
    readonly logoAddresses = computed(() => {
        const address = this.logo();
        return address && !this.logoFailed() ? [address] : [];
    });
    readonly name = input('');
    readonly disabled = input(false);
    /**
     * 3R-CASE-ROND-SONDE (Hugo, 5 Dec 2026 at 02:48: « oui »): the channel
     * clicked is still starting — the account's place asked, then its first
     * picture awaited (the provider may still count our own probe for ~11 s).
     * Its tile has left the screen once the player opens, so the row says it
     * too: a spinner on its logo, as on the tile, after 300 ms.
     */
    readonly starting = input(false);
    readonly statusLabel = input('');
    /**
     * Idea 50: what the channel really sent when it was watched here
     * (« 1080p · 50 i/s »), at the start of the row's last line: the name's
     * is cut already. Null: never watched, nothing is said.
     */
    readonly seenQuality = input<string | null>(null);
    /** The name without its frames (idea 7, C104 A: « FR - TF1 FHD ◉ »). */
    private readonly shownName = computed(() =>
        channelNameWithoutFrames(this.name())
    );
    readonly displayName = computed(() => {
        const name = applyChannelNameStrip(
            this.shownName(),
            this.settingsStore.stripCountryPrefix?.()
        );
        return this.version() === null ? name : channelNameWithoutQuality(name);
    });
    /**
     * Idea 44: « FHD », the button that asks for the channel's other versions,
     * '' when this one says no quality; the name then leaves its quality to
     * it. Null: a single version, no button.
     */
    readonly version = input<string | null>(null);
    /** The logo slot's letters when the channel has no picture (TF1, DA1). */
    readonly initials = computed(() => channelInitials(this.shownName()));
    readonly showFavoriteButton = input(false);
    readonly showAuxActionButton = input(false);
    readonly showProgramInfoButton = input(true);
    readonly showDetailsContextMenu = input(false);
    /** `null`: not read yet, the star's place is kept without it. */
    readonly isFavorite = input<boolean | null>(false);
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
    /** Explicit keyboard playback (Enter or Space on the row's button). */
    readonly keyboardActivated = output<void>();
    readonly favoriteToggled = output<MouseEvent>();
    /** The version's button, for the menu to open under it. */
    readonly versionClicked = output<HTMLElement>();
    readonly auxActionClicked = output<MouseEvent>();
    readonly contextMenuRequested = output<MouseEvent>();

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

    onVersionClick(event: MouseEvent): void {
        event.stopPropagation();
        this.versionClicked.emit(event.currentTarget as HTMLElement);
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
}
