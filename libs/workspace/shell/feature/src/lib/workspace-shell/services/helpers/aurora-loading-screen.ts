import type {
    ContentType,
    XtreamContentLoadState,
} from '@iptvnator/portal/xtream/data-access';
import {
    normalizeXtreamContentTypes,
    type XtreamContentType,
} from '@iptvnator/shared/interfaces';

/**
 * Aurora's loading screen (proposal N2, validated by Hugo on 17 Nov 2026):
 * full screen only when new content comes from the provider AND it takes
 * longer than this; a load that finishes sooner shows nothing at all. The
 * same delay as the old Aurora screen.
 */
export const AURORA_LOADING_SCREEN_DELAY_MS = 450;

/** Once up, it stays this long, so it never flashes (old Aurora, D254). */
export const AURORA_LOADING_SCREEN_MIN_VISIBLE_MS = 1400;

/**
 * The finished state ("ready", 100 %) stays this long: the bar gets there
 * (240 ms), then the app opens. 900 ms in the old Aurora (D260), shortened by
 * Hugo on 22 Dec 2026 (C628 B).
 */
export const AURORA_LOADING_SCREEN_READY_PAUSE_MS = 300;

/** Past this, the screen says the provider is slow (old Aurora, D289). */
export const AURORA_LOADING_SCREEN_SLOW_AFTER_MS = 12_000;

export type AuroraLoadingScreenState = 'hidden' | 'loading' | 'ready';

/** `prepare`: a refresh getting the saved library ready first. */
export type AuroraLoadingStepKey = 'prepare' | ContentType;

export type AuroraLoadingStepState = 'done' | 'current' | 'waiting';

export interface AuroraLoadingStep {
    readonly key: AuroraLoadingStepKey;
    readonly state: AuroraLoadingStepState;
    /** Items for this step, only when the store has the number. */
    readonly count: number | null;
    /** Share of the step already received, 0 to 1. */
    readonly fraction: number;
}

export interface AuroraLoadingStepsInput {
    /** The account's content selection (`xtreamContentTypes`). */
    readonly contentTypes: readonly XtreamContentType[] | undefined;
    readonly loadStates: Partial<Record<ContentType, XtreamContentLoadState>>;
    readonly activeType: ContentType | null;
    /** Progress of the current step (import or refresh preparation). */
    readonly current: number;
    readonly total: number;
    /** Items held per type once received (the store's stream lists). */
    readonly received: Partial<Record<ContentType, number>>;
    /** A refresh is preparing the saved library right now. */
    readonly preparing: boolean;
    /** A refresh preparation ran earlier while this screen was up. */
    readonly hadPreparation: boolean;
    readonly ready: boolean;
    /** The loop runs in `IMPORT_ORDER`: a first import only (idea 111). */
    readonly inOrder: boolean;
}

/** What the bar's ring says while the loading screen is away (idea 111). */
export interface AuroraWorkRing {
    /** Of the import; null for an update in place, which has no number. */
    readonly percent: number | null;
    readonly label: string;
}

/**
 * The order a first import runs in, and the screen lists; any other starts
 * with the open page (`with-content.feature.ts`).
 */
const IMPORT_ORDER: readonly ContentType[] = ['live', 'vod', 'series'];

const SELECTION_TYPE: Record<ContentType, XtreamContentType> = {
    live: 'live',
    vod: 'movie',
    series: 'series',
};

function progressOf(
    current: number,
    total: number
): {
    count: number | null;
    fraction: number;
} {
    if (total <= 0) return { count: null, fraction: 0 };
    return {
        count: total,
        fraction: Math.min(1, Math.max(0, current / total)),
    };
}

/**
 * The steps the screen lists, from what the Xtream store reports; nothing
 * is predicted. A type is done once the store marks it ready or a first
 * import, which runs live, movies then series, has moved past it. While a
 * refresh prepares, what the store still holds is about to be replaced:
 * none is done yet.
 */
export function buildAuroraLoadingSteps(
    input: AuroraLoadingStepsInput
): AuroraLoadingStep[] {
    const selection = normalizeXtreamContentTypes(input.contentTypes);
    const types = IMPORT_ORDER.filter((type) =>
        selection.includes(SELECTION_TYPE[type])
    );
    const activeIndex =
        input.activeType === null ? -1 : IMPORT_ORDER.indexOf(input.activeType);
    const preparingNow = input.preparing && !input.ready;
    const typeDone = (type: ContentType): boolean =>
        input.ready ||
        (!preparingNow &&
            input.activeType !== type &&
            (input.loadStates[type] === 'ready' ||
                (input.inOrder && IMPORT_ORDER.indexOf(type) < activeIndex)));

    const steps: AuroraLoadingStep[] = [];
    if (input.preparing || input.hadPreparation) {
        steps.push(
            preparingNow
                ? {
                      key: 'prepare',
                      state: 'current',
                      ...progressOf(input.current, input.total),
                  }
                : { key: 'prepare', state: 'done', count: null, fraction: 1 }
        );
    }
    // Before the loop names its first type, the next type due is current.
    const firstDue =
        preparingNow || input.activeType !== null
            ? null
            : (types.find((type) => !typeDone(type)) ?? null);
    for (const type of types) {
        if (typeDone(type)) {
            const received = input.received[type];
            steps.push({
                key: type,
                state: 'done',
                count: received && received > 0 ? received : null,
                fraction: 1,
            });
        } else if (input.activeType === type && !preparingNow) {
            steps.push({
                key: type,
                state: 'current',
                ...progressOf(input.current, input.total),
            });
        } else if (type === firstDue) {
            steps.push({
                key: type,
                state: 'current',
                count: null,
                fraction: 0,
            });
        } else {
            steps.push({
                key: type,
                state: 'waiting',
                count: null,
                fraction: 0,
            });
        }
    }
    return steps;
}

/**
 * Finished steps plus the received share of the current one; 100 only once
 * the screen is ready, so it never claims more than what arrived.
 */
export function auroraLoadingPercent(
    steps: readonly AuroraLoadingStep[],
    ready: boolean
): number {
    if (ready) return 100;
    if (steps.length === 0) return 0;
    const done = steps.filter((step) => step.state === 'done').length;
    const current = steps.find((step) => step.state === 'current');
    const value = ((done + (current?.fraction ?? 0)) / steps.length) * 100;
    return Math.min(99, Math.floor(value));
}

/** A category as the store holds it: from the provider or the database. */
export interface AuroraLoadingCategory {
    readonly category_name?: string;
    readonly name?: string;
}

/** How many category names a journal line quotes. */
export const AURORA_LOADING_JOURNAL_SAMPLE = 3;

/** A line of the journal: what really came from the provider, per step. */
export interface AuroraLoadingJournalLine {
    readonly key: AuroraLoadingStepKey;
    readonly state: 'done' | 'current';
    /** Items received so far, only when the store has the number. */
    readonly received: number | null;
    readonly fraction: number;
    /** Categories the provider sent for this type (0 for `prepare`). */
    readonly categories: number;
    /** The first category names, as the provider wrote them. */
    readonly sample: readonly string[];
}

/**
 * The journal beside the steps (the old Aurora's « Le journal », validated
 * on 4 Oct 2026), from what the store holds: a line per step started, the
 * latest on top. IPTVnator publishes the categories of every type at once,
 * before the streams, and no count per category: the journal quotes the
 * first names and the number of categories, never a guessed count.
 */
export function buildAuroraLoadingJournal(
    steps: readonly AuroraLoadingStep[],
    categories: Partial<
        Record<ContentType, readonly AuroraLoadingCategory[] | undefined>
    >
): AuroraLoadingJournalLine[] {
    const lines: AuroraLoadingJournalLine[] = [];
    for (const step of steps) {
        if (step.state === 'waiting') continue;
        const list = step.key === 'prepare' ? [] : (categories[step.key] ?? []);
        const sample: string[] = [];
        for (const category of list) {
            const name = (category.category_name ?? category.name ?? '').trim();
            if (name) sample.push(name);
            if (sample.length === AURORA_LOADING_JOURNAL_SAMPLE) break;
        }
        lines.push({
            key: step.key,
            state: step.state,
            received:
                step.count === null
                    ? null
                    : step.state === 'current'
                      ? Math.floor(step.count * step.fraction)
                      : step.count,
            fraction: step.fraction,
            categories: list.length,
            sample,
        });
    }
    return lines.reverse();
}

/** "host:port" of the provider, or null when the URL does not parse. */
export function auroraLoadingServerLabel(
    serverUrl: string | undefined
): string | null {
    if (!serverUrl) return null;
    try {
        return new URL(serverUrl).host || null;
    } catch {
        return null;
    }
}

/**
 * 3R-CHARGEMENT-SERVEUR-DEUX-FOIS: the server beside the account's name, unless
 * the name already is it — the welcome names an account after its address, and
 * the head said « <host> · <host> ». Its port alone is no news either.
 */
export function auroraLoadingHeadServer(
    account: string | null,
    server: string | null
): string | null {
    if (!server) return null;
    const name = account?.trim().toLowerCase();
    if (!name) return server;
    const host = server.toLowerCase();
    return name === host || name === host.replace(/:\d+$/, '') ? null : server;
}
