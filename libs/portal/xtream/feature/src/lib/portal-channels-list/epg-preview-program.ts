import { EpgItem, EpgProgram } from '@iptvnator/shared/interfaces';
import { EPG_REFILL_MIN_INTERVAL_MS } from './epg-refill-limiter.service';

/**
 * Selection rules for the "current program" line under a channel row, kept
 * out of the component so both the scroll-driven fill and the periodic
 * refresh (#767) read the guide the same way.
 *
 * Every comparison here takes an explicit `nowMs` in the PROVIDER's clock
 * (`epgProviderClockMs`), never `Date.now()` — the EPG display offset moves
 * "now", not the programmes.
 *
 * A programme occupies `[start, stop)`: at exactly its stop time it is over
 * and its successor has begun. One rule for every function below, so the
 * "has it ended" and "what is on air" answers cannot disagree on the
 * boundary and leave the row a minute behind the rest of the EPG surfaces.
 */

/**
 * Milliseconds for one guide boundary. The provider's unix timestamp wins
 * when it is present; the ISO string is the fallback. `NaN` when neither
 * form parses, so callers must check before comparing.
 */
export function epgBoundaryMs(
    dateValue: string | undefined,
    unixTimestampValue: string | undefined
): number {
    const unixTimestamp = Number(unixTimestampValue);
    if (Number.isFinite(unixTimestamp) && unixTimestamp > 0) {
        return unixTimestamp * 1000;
    }

    return new Date(dateValue ?? '').getTime();
}

/** Same boundary in whole seconds, or `null` when neither form parses. */
export function epgBoundarySeconds(
    dateValue: string | undefined,
    unixTimestampValue: string | undefined
): number | null {
    const boundaryMs = epgBoundaryMs(dateValue, unixTimestampValue);
    return Number.isFinite(boundaryMs) ? Math.floor(boundaryMs / 1000) : null;
}

function epgItemStartMs(item: EpgItem): number {
    return epgBoundaryMs(item.start, item.start_timestamp);
}

function epgItemEndMs(item: EpgItem): number {
    return epgBoundaryMs(item.stop ?? item.end, item.stop_timestamp);
}

/**
 * The programme to show for a row or a tile: the one on air at `nowMs`, else
 * the next one to start.
 *
 * `null` when every item has already ended: a finished programme must never
 * be presented as the current one, which is the whole point of the periodic
 * refresh. Returning the newest ended item instead would be just as wrong —
 * the row would still name a programme that is over.
 *
 * True of a row that shows nothing yet, too. It used to take the earliest
 * known item rather than stay blank: a channel whose guide had stopped then
 * named a programme six days old as if it were on
 * (DEFAUT-LIGNE-EMISSION-D-UN-AUTRE-JOUR). Blank, it says it has no
 * programme, and is asked for again no more often: an ended programme and
 * none at all are the same to the refresh.
 *
 * The last programme begun whose end does not parse is not known to be over:
 * it shows, as `hasEpgProgramEnded` keeps it, rather than have its row asked
 * for again at every refill. Another one begun since proves it over.
 */
export function pickAiringOrUpcomingEpgItem(
    items: readonly EpgItem[],
    nowMs: number
): EpgItem | null {
    if (items.length === 0) {
        return null;
    }

    const byStart = [...items].sort(
        (left, right) => epgItemStartMs(left) - epgItemStartMs(right)
    );

    const airing = byStart.find(
        (item) => nowMs >= epgItemStartMs(item) && nowMs < epgItemEndMs(item)
    );

    const known =
        airing ?? byStart.find((item) => epgItemStartMs(item) > nowMs);
    if (known) return known;

    const lastBegun = byStart
        .filter((item) => epgItemStartMs(item) <= nowMs)
        .pop();
    return lastBegun && !Number.isFinite(epgItemEndMs(lastBegun))
        ? lastBegun
        : null;
}

function epgProgramStartMs(program: EpgProgram): number {
    return program.startTimestamp != null
        ? program.startTimestamp * 1000
        : new Date(program.start ?? '').getTime();
}

function epgProgramEndMs(program: EpgProgram): number {
    return program.stopTimestamp != null
        ? program.stopTimestamp * 1000
        : new Date(program.stop ?? '').getTime();
}

/**
 * Whether the programme already on screen has run out.
 *
 * An unreadable end time answers `false`: the row keeps what it has instead
 * of asking the provider for a replacement once a minute, forever.
 */
export function hasEpgProgramEnded(
    program: EpgProgram,
    nowMs: number
): boolean {
    const endMs = epgProgramEndMs(program);
    return Number.isFinite(endMs) ? endMs <= nowMs : false;
}

/**
 * Whether the programme on screen ended so long ago that nothing is coming
 * after it. For one refill interval it stays, its successor being asked for:
 * a refreshing row never blanks out. Past it, the guide has stopped, and the
 * row says so rather than name a programme that is over.
 *
 * An unreadable end time answers `false`, as above.
 */
export function isEpgProgramLongOver(
    program: EpgProgram,
    nowMs: number
): boolean {
    return nowMs - epgProgramEndMs(program) > EPG_REFILL_MIN_INTERVAL_MS;
}

/** Elapsed percentage, or `null` while `nowMs` sits outside the programme. */
export function epgProgramProgressPercent(
    program: EpgProgram,
    nowMs: number
): number | null {
    const startMs = epgProgramStartMs(program);
    const endMs = epgProgramEndMs(program);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
        return null;
    }

    if (nowMs < startMs || nowMs >= endMs) {
        return null;
    }

    return ((nowMs - startMs) / (endMs - startMs)) * 100;
}

/** Guide item in the shape the shared channel-row components render. */
export function toSharedEpgProgram(program: EpgItem): EpgProgram {
    return {
        start: program.start,
        stop: program.stop ?? program.end,
        channel: program.channel_id ?? program.id,
        title: program.title,
        desc: program.description ?? null,
        category: null,
        startTimestamp: epgBoundarySeconds(
            program.start,
            program.start_timestamp
        ),
        stopTimestamp: epgBoundarySeconds(
            program.stop ?? program.end,
            program.stop_timestamp
        ),
    };
}
