import { DatePipe } from '@angular/common';
import {
    Component,
    computed,
    ElementRef,
    inject,
    ChangeDetectionStrategy,
    viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { differenceInMinutes } from 'date-fns';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { SettingsStore, injectTranslationTick } from '@iptvnator/services';
import { getProgramTimeMs } from '../epg-program.utils';

export type EpgItemDialogAction =
    'live' | 'timeshift' | 'copy-catchup-url' | 'download-catchup';

/**
 * What the guide's programme dialog and sheet can answer: the timeline's
 * actions, plus « Revoir depuis le début » (idea 17) — the guide alone offers
 * it, so the timeline and the list keep the narrow type. (« Programmer
 * l'enregistrement » left Aurora with the recordings, C125.)
 */
export type EpgGuideDialogAction = EpgItemDialogAction | 'start-over';

/**
 * The programme before or after the one shown, for a host without any view of
 * the guide (a phone: the mobile app, 6.5). Touched, its own sheet takes this
 * one's place: the dialog stays, and answers for the programme shown last.
 */
export interface EpgSheetNeighbour {
    readonly title: string;
    /** In display time, the guide's offset applied. */
    readonly startMs: number;
    readonly open: () => EpgItemDialogData;
}

export type EpgItemDialogData = EpgProgram & {
    /** Host can resolve an archive URL without starting playback. */
    archiveUrlAvailable?: boolean;
    archiveDownloadAvailable?: boolean;
    channelName?: string | null;
    channel_name?: string | null;
    display_name?: string | null;
    /** Channel logo, before the channel's name; nothing when absent. */
    channelLogo?: string | null;
    /** State-aware primary action; closes the dialog with this value. */
    primaryAction?: EpgItemDialogAction | null;
    /** Show a "catch-up unavailable" note instead of an action button. */
    archiveUnavailableNote?: boolean;
    /**
     * Idea 17 (CHOISIES.md:82): beside « Regarder », a programme on air the
     * guide can play again from its start; only the guide sets it.
     */
    startOver?: boolean;
    /**
     * The button goes down on what replays it, in the guide's sheet
     * (`EpgGuideCatchUp.ahead`); only the guide sets it.
     */
    ahead?: (event: PointerEvent) => void;
    /** The programmes on either side; only a phone's player sets them. */
    before?: EpgSheetNeighbour | null;
    after?: EpgSheetNeighbour | null;
};

@Component({
    selector: 'app-epg-item-description',
    templateUrl: './epg-item-description.component.html',
    styleUrls: ['./epg-item-description.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, MatDialogModule, MatIcon, TranslatePipe],
})
export class EpgItemDescriptionComponent {
    dialogData = inject<EpgItemDialogData>(MAT_DIALOG_DATA);
    private readonly translate = inject(TranslateService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly languageTick = injectTranslationTick();
    private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');
    private readonly desc = viewChild<ElementRef<HTMLElement>>('desc');

    epgProgram: EpgProgram = this.dialogData;
    channelName: string | null = null;
    channelLogo: string | null = null;
    /** Set when the logo image fails to load: it leaves the line. */
    logoFailed = false;
    duration: string | null = null;
    primaryAction: EpgItemDialogAction | null = null;
    archiveUnavailableNote = false;
    /**
     * Display-time ms timestamps for the date pipe (unix timestamp preferred
     * when present, then shifted by the EPG display offset).
     */
    startMs = 0;
    stopMs = 0;
    readonly currentLocale = computed(() => {
        this.languageTick();
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
    });

    constructor() {
        this.show(this.dialogData);
    }

    /** The sheet of the programme beside, in this one's place, from its top. */
    protected turnTo(beside: EpgSheetNeighbour): void {
        this.show(beside.open());
        for (const part of [this.body(), this.desc()]) {
            if (part) part.nativeElement.scrollTop = 0;
        }
    }

    private show(data: EpgItemDialogData): void {
        this.dialogData = data;
        this.epgProgram = data;
        // Check multiple possible field names for channel name
        this.channelName =
            this.dialogData.channelName ||
            this.dialogData.channel_name ||
            this.dialogData.display_name ||
            null;
        // Prefer the channel logo; fall back to the programme/EPG icon
        // (M3U playlists without tvg-logo still get an icon from the EPG feed).
        this.channelLogo =
            this.dialogData.channelLogo?.trim() ||
            this.epgProgram.iconUrl?.trim() ||
            null;
        this.duration = this.calculateDuration();
        this.primaryAction = this.dialogData.primaryAction ?? null;
        this.archiveUnavailableNote =
            this.dialogData.archiveUnavailableNote ?? false;
        // Opened imperatively from six surfaces (timeline, list, channel rows,
        // the programme guide grid and its search), so the dialog reads the
        // display offset itself instead of trusting every opener to forward it.
        const offsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes();
        this.startMs = getProgramTimeMs(
            this.epgProgram.start,
            this.epgProgram.startTimestamp,
            offsetMinutes
        );
        this.stopMs = getProgramTimeMs(
            this.epgProgram.stop,
            this.epgProgram.stopTimestamp,
            offsetMinutes
        );
    }

    private calculateDuration(): string | null {
        if (!this.epgProgram.start || !this.epgProgram.stop) return null;
        try {
            const start = new Date(this.epgProgram.start);
            const stop = new Date(this.epgProgram.stop);
            const mins = differenceInMinutes(stop, start);
            if (mins < 60) {
                return `${mins} min`;
            }
            const hours = Math.floor(mins / 60);
            const remainingMins = mins % 60;
            return remainingMins > 0
                ? `${hours}h ${remainingMins}m`
                : `${hours}h`;
        } catch {
            return null;
        }
    }
}
