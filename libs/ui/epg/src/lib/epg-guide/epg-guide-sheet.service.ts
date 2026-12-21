import { computed, Injectable, signal } from '@angular/core';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { Observable } from 'rxjs';
import type {
    EpgGuideDialogAction,
    EpgItemDialogData,
} from '../epg-item-description/epg-item-description.component';
import type { EpgGuideChannel } from './epg-guide-source';

/** The programme shown by the sheet beside the image, and how to answer it. */
export interface EpgGuideSheetEntry {
    /** The same data the programme dialog would have been given. */
    readonly data: EpgItemDialogData;
    /** The programme's channel schedule, for « Ensuite ». */
    readonly schedule: readonly EpgProgram[];
    /** What had the focus when it opened — the card, most of the time. */
    readonly returnFocus: Element | null;
    /** Hand the chosen action back to the guide; the sheet then closes. */
    choose(action: EpgGuideDialogAction): void;
}

/**
 * C65 A (4), Idée 2 « La frise sous l'image » (`guide-tv.html`, `.i2-fiche`):
 * a programme picked in the guide opens its sheet beside the image instead of
 * in the programme dialog. That sheet is drawn by the host's docked strip
 * (`app-epg-guide-now-playing`) and the guide is its sibling, so they meet
 * here. `open` answers like `EpgProgrammeDialogService.open` — the action
 * chosen, then completion — so the guide treats both the same way. Only while
 * a tall sheet is on screen (`attach`): the collapsed strip, a phone, the
 * 128px strip of the other themes or a host without a strip keep the dialog.
 */
@Injectable({ providedIn: 'root' })
export class EpgGuideSheetService {
    private readonly tallSheets = signal(0);
    private readonly current = signal<EpgGuideSheetEntry | null>(null);
    private end?: () => void;
    private readonly guideRows = signal<
        (() => readonly EpgGuideChannel[]) | null
    >(null);

    readonly entry = this.current.asReadonly();
    readonly available = computed(() => this.tallSheets() > 0);

    /**
     * #27: the open guide's rows on screen, filters applied, so that the
     * strip replays what plays with the queue the I key's sheet gives
     * (`EpgGuideDialogHost.rows`); call the result once the guide goes.
     */
    showRows(rows: () => readonly EpgGuideChannel[]): () => void {
        this.guideRows.set(rows);
        return () => {
            if (this.guideRows() === rows) this.guideRows.set(null);
        };
    }

    /** The rows the open guide shows, read now; null without a guide. */
    displayedRows(): readonly EpgGuideChannel[] | null {
        return this.guideRows()?.() ?? null;
    }

    /** A tall sheet came on screen; call the result once it leaves. */
    attach(): () => void {
        this.tallSheets.update((count) => count + 1);
        let attached = true;
        return () => {
            if (!attached) return;
            attached = false;
            this.tallSheets.update((count) => count - 1);
            if (this.tallSheets() === 0) this.close();
        };
    }

    open(
        data: EpgItemDialogData,
        schedule: readonly EpgProgram[],
        signal?: AbortSignal
    ): Observable<EpgGuideDialogAction | undefined> {
        return new Observable<EpgGuideDialogAction | undefined>(
            (subscriber) => {
                if (signal?.aborted) {
                    subscriber.complete();
                    return undefined;
                }
                this.close();
                const finish = () => subscriber.complete();
                const entry: EpgGuideSheetEntry = {
                    data,
                    schedule,
                    returnFocus:
                        typeof document === 'undefined'
                            ? null
                            : document.activeElement,
                    // Once replaced or closed, its subscriber has completed,
                    // so a late choice from it goes nowhere.
                    choose: (action) => {
                        subscriber.next(action);
                        subscriber.complete();
                    },
                };
                this.current.set(entry);
                this.end = finish;
                signal?.addEventListener('abort', finish, { once: true });
                return () => {
                    signal?.removeEventListener('abort', finish);
                    if (this.current() === entry) {
                        this.current.set(null);
                        this.end = undefined;
                    }
                };
            }
        );
    }

    /** Close the open programme, if any, without an action. */
    close(): void {
        this.end?.();
    }
}
