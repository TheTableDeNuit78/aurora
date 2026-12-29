import { DestroyRef, inject } from '@angular/core';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { getProgramTimeMs } from '../epg-program.utils';
import { EMPTY, finalize, type Observable } from 'rxjs';
import {
    EpgGuideDialogAction,
    EpgItemDialogData,
} from '../epg-item-description/epg-item-description.component';
import { EpgProgrammeDialogService } from '../epg-programme-dialog.service';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import { EpgGuideSheetService } from './epg-guide-sheet.service';
import {
    EpgGuideCatchUp,
    EpgGuideChannel,
    EpgGuideSearchHit,
} from './epg-guide-source';

export interface EpgGuideDialogHost {
    /** The rows currently rendered, in display order. */
    rows(): readonly EpgGuideChannel[];
    /** EPG display offset in minutes; search hits carry provider instants. */
    offsetMinutes(): number;
    /** Move the keyboard focus to a row and scroll it into view. */
    focusRow(rowIndex: number): void;
    /** Switch playback to the channel (a no-op when it already plays). */
    activate(channel: EpgGuideChannel): void;
    catchUp(): EpgGuideCatchUp | undefined;
    isChannelVisible?(epgKey: string): boolean;
    /**
     * The channel's loaded programmes, for the sheet beside the image to say
     * what comes next (C65 A (4)); the dialog never needed them.
     */
    schedule?(channel: EpgGuideChannel): readonly EpgProgram[];
}

/**
 * Whether `row` is the channel a search hit belongs to: the same id, and the
 * same EPG key when the hit names one (synthetic copies share an id).
 */
export function searchHitMatchesRow(
    hit: EpgGuideSearchHit,
    row: EpgGuideChannel
): boolean {
    return (
        row.id === hit.channelId &&
        (hit.channelEpgKey === undefined || row.epgKey === hit.channelEpgKey)
    );
}

/**
 * Every programme-dialog entry point of the guide: a card's details, a
 * catch-up request and a search hit. Split out of the shell component, which
 * owns rows, focus and playback and supplies them through the host.
 *
 * C65 A (4): while the tall sheet beside the image is on screen (`sheet`),
 * the programme opens there instead of in the dialog, and answers the same
 * way; without one, the dialog, as before.
 */
export class EpgGuideDialogController {
    private details?: { epgKey: string | null; owner: AbortController };
    constructor(
        private readonly programmeDialog: EpgProgrammeDialogService,
        private readonly host: EpgGuideDialogHost,
        private readonly sheet?: EpgGuideSheetService
    ) {}

    openDetails(
        channel: EpgGuideChannel | undefined,
        item: TimelineRenderBlock | undefined
    ): void {
        if (!channel || !item) {
            return;
        }
        const when = item.block.when;
        const program = item.block.program;
        // Idea 17: on air, « Revoir depuis le début » beside « Regarder »,
        // when the host can both tell and play it.
        const catchUp = this.host.catchUp();
        const startOver =
            when === 'now' &&
            !!catchUp?.startOver &&
            (catchUp.canStartOver?.(channel, program) ?? false);
        this.openForChannel(
            channel.epgKey,
            {
                ...program,
                channelName: channel.name,
                channelLogo: channel.logoUrl,
                primaryAction:
                    when === 'now'
                        ? 'live'
                        : item.canCatchUp
                          ? 'timeshift'
                          : null,
                archiveUnavailableNote: when === 'past' && !item.canCatchUp,
                startOver,
                ahead:
                    catchUp?.ahead &&
                    ((event) => catchUp.ahead?.(event, channel, program)),
            },
            channel
        ).subscribe((result: EpgGuideDialogAction | undefined) => {
            if (result === 'live') {
                this.host.activate(channel);
            } else if (result === 'timeshift') {
                this.watch(channel, item);
            } else if (result === 'start-over' && startOver) {
                this.host
                    .catchUp()
                    ?.startOver?.(channel, program, this.host.rows());
            }
        });
    }

    watch(channel: EpgGuideChannel, item: TimelineRenderBlock): void {
        this.host
            .catchUp()
            ?.watch(channel, item.block.program, this.host.rows());
    }

    /** The row of the hit's channel; -1 when the guide does not show it. */
    rowOf(hit?: EpgGuideSearchHit | null): number {
        return !hit || hit.channelId === null
            ? -1
            : this.host
                  .rows()
                  .findIndex((row) => searchHitMatchesRow(hit, row));
    }

    /**
     * Open a search hit. When the host resolved the hit's row, focus and reveal
     * it and label the dialog with that channel; an unresolved hit still opens,
     * just without a channel.
     */
    openSearchResult(hit: EpgGuideSearchHit): void {
        const rowIndex = this.rowOf(hit);
        const channel = rowIndex < 0 ? null : this.host.rows()[rowIndex];
        if (channel) {
            this.host.focusRow(rowIndex);
        }
        this.openForChannel(
            hit.channelEpgKey ?? channel?.epgKey,
            channel
                ? {
                      ...hit.program,
                      channelName: channel.name,
                      channelLogo: channel.logoUrl,
                  }
                : {
                      ...hit.program,
                      channelName: hit.channelName ?? null,
                  },
            channel
        ).subscribe();
    }

    checkVisibility(): void {
        if (
            this.details?.epgKey &&
            this.host.isChannelVisible?.(this.details.epgKey) === false
        )
            this.close();
    }

    close(): void {
        this.details?.owner.abort();
        this.details = undefined;
    }

    /**
     * C65 A (4): close the programme open beside the image, if one is — the
     * sheet is not modal, so Escape and a click that tunes a channel close it.
     * Says whether there was one.
     */
    closeSheet(): boolean {
        if (!this.sheet?.entry()) return false;
        this.close();
        this.sheet.close();
        return true;
    }

    private openForChannel(
        epgKey: string | null | undefined,
        data: EpgItemDialogData,
        channel?: EpgGuideChannel | null
    ) {
        if (epgKey && this.host.isChannelVisible?.(epgKey) === false)
            return EMPTY;
        this.close();
        const details = {
            epgKey: epgKey ?? null,
            owner: new AbortController(),
        };
        this.details = details;
        const opened: Observable<EpgGuideDialogAction | undefined> =
            this.sheet?.available()
                ? this.sheet.open(
                      data,
                      channel ? (this.host.schedule?.(channel) ?? []) : [],
                      details.owner.signal
                  )
                : this.programmeDialog.open(data, details.owner.signal);
        return opened.pipe(
            finalize(() => {
                if (this.details === details) this.details = undefined;
            })
        );
    }

    /**
     * A hit's start as the guide displays it. Results come straight from the
     * host's EPG store, so they carry provider instants and must go through
     * the same display-offset shift as every other time in the guide.
     */
    searchHitStartMs(hit: EpgGuideSearchHit): number {
        return getProgramTimeMs(
            hit.program.start,
            hit.program.startTimestamp,
            this.host.offsetMinutes()
        );
    }
}

/**
 * The guide's controller, with the programme dialog and the sheet beside the
 * image (C65 A (4)) taken from the injector; call it in an injection context.
 * While the guide lives, the strip beside the image replays what plays with
 * the rows on screen, as this controller's I-key sheet does (#27).
 */
export function injectEpgGuideDialogs(
    host: EpgGuideDialogHost
): EpgGuideDialogController {
    const sheet = inject(EpgGuideSheetService);
    inject(DestroyRef).onDestroy(sheet.showRows(() => host.rows()));
    return new EpgGuideDialogController(
        inject(EpgProgrammeDialogService),
        host,
        sheet
    );
}
