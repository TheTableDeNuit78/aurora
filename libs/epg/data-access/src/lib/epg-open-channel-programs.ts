import { BehaviorSubject, Observable, Subscription } from 'rxjs';
import { EpgProgram } from '@iptvnator/shared/interfaces';

/** A busy channel holds some 2,900 programmes: the last few are enough. */
const REMEMBERED_CHANNELS = 5;

/**
 * The programmes of the channel being watched, and of no other
 * (5-M3U-PROGRAMME-DE-LA-CHAINE-D-AVANT-F2).
 *
 * Opening a channel used to leave the previous one's programmes under its
 * name until the guide answered, and an answer the previous channel was still
 * waiting for could land last and stay. Here one request lives at a time, and
 * a channel opens on what was said last of it, or on nothing yet
 * (`awaited$`) — never on another's.
 *
 * Deliberately not `@Injectable`, as `EpgProgramCache`: its owner knows when
 * the guides changed, and asks.
 */
export class EpgOpenChannelPrograms {
    private readonly programs = new BehaviorSubject<EpgProgram[]>([]);
    private readonly awaited = new BehaviorSubject(false);
    private channelId = '';
    private request = Subscription.EMPTY;
    /** Replaced, never emptied: an answer asked before writes in the old one. */
    private remembered = new Map<string, EpgProgram[]>();

    readonly programs$ = this.programs.asObservable();
    /** The guide was asked and nothing is known yet: not « no programme ». */
    readonly awaited$ = this.awaited.asObservable();

    /** `answer$` ends without a value when the guide could not be read. */
    open(channelId: string, answer$: Observable<EpgProgram[]>): void {
        this.request.unsubscribe();
        const remembered = this.remembered;
        const last = remembered.get(channelId);
        if (channelId !== this.channelId) {
            this.channelId = channelId;
            this.programs.next(last ?? []);
        }
        this.awaited.next(!last && this.programs.value.length === 0);
        this.request = answer$.subscribe({
            next: (programs) => {
                this.remember(remembered, channelId, programs);
                this.programs.next(programs);
                this.awaited.next(false);
            },
            complete: () => this.awaited.next(false),
        });
    }

    /** The guides changed: what they said is not to be shown again. */
    forget(): void {
        this.remembered = new Map();
    }

    /** The guides are no longer the ones asked: nothing is known any more. */
    reset(): void {
        this.request.unsubscribe();
        this.forget();
        this.programs.next([]);
        this.awaited.next(false);
    }

    private remember(
        remembered: Map<string, EpgProgram[]>,
        channelId: string,
        programs: EpgProgram[]
    ): void {
        remembered.delete(channelId);
        remembered.set(channelId, programs);
        if (remembered.size > REMEMBERED_CHANNELS) {
            remembered.delete(remembered.keys().next().value as string);
        }
    }
}
