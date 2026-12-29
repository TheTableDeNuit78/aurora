import {
    type EpgItem,
    hasEpgItemOnAirAtProviderClock,
    windowEpgItemsAtProviderClock,
} from '@iptvnator/shared/interfaces';

/** Past this many answers, those too old to be one go, the oldest first. */
export const KEPT_EPG_ANSWERS_LIMIT = 500;
/** Past that, the provider is asked again. */
const GOOD_FOR_MS = 5 * 60 * 1000;

interface KeptAnswer {
    items: EpgItem[];
    heardAt: number;
}

function isOld({ heardAt }: KeptAnswer): boolean {
    return Date.now() - heardAt > GOOD_FOR_MS;
}

/**
 * Nothing in it is on or to come: a guide that has stopped says no more than
 * an empty one (DEFAUT-LIGNE-EMISSION-D-UN-AUTRE-JOUR).
 */
export function hasRunOut(
    items: readonly EpgItem[],
    offsetMinutes: number
): boolean {
    return !windowEpgItemsAtProviderClock(items, offsetMinutes, 1).length;
}

/**
 * What the guide of each channel said last, for `EpgQueueService`. A too old
 * answer is one no more, and stays for what it has on air
 * (5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4).
 */
export class KeptEpgAnswers {
    private readonly answers = new Map<number, KeptAnswer>();

    streamIds(): Iterable<number> {
        return this.answers.keys();
    }

    /** The last one, whatever its age. */
    last(streamId: number): EpgItem[] | null {
        return this.answers.get(streamId)?.items ?? null;
    }

    /** The last one while it is good: the provider need not be asked. */
    good(streamId: number): EpgItem[] | null {
        const answer = this.answers.get(streamId);
        return answer && !isOld(answer) ? answer.items : null;
    }

    /** The last one, whatever its age, while a programme of it is on. */
    onAir(streamId: number, offsetMinutes: number): EpgItem[] | null {
        const items = this.last(streamId);
        return items && hasEpgItemOnAirAtProviderClock(items, offsetMinutes)
            ? items
            : null;
    }

    keep(streamId: number, items: EpgItem[]): void {
        // Written last: the oldest answer stays the first one.
        this.answers.delete(streamId);
        this.answers.set(streamId, { items, heardAt: Date.now() });
        for (const [oldest, answer] of this.answers) {
            if (this.answers.size <= KEPT_EPG_ANSWERS_LIMIT) break;
            if (!isOld(answer)) break;
            this.answers.delete(oldest);
        }
    }

    forget(streamId: number): void {
        this.answers.delete(streamId);
    }

    forgetAll(): void {
        this.answers.clear();
    }
}
