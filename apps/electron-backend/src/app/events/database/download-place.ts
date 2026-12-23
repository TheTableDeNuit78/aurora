import { setTimeout as sleep } from 'node:timers/promises';
import { eq, sql } from 'drizzle-orm';
import {
    XTREAM_CLIENT_USER_AGENT,
    xtreamAccountOfStream,
    type StreamAccount,
} from '@iptvnator/shared/interfaces';
import * as schema from '../../database/schema';
import {
    noteDownloadStop,
    placeLostLately,
    streamsLetGo,
    streamsReading,
} from '../../services/streams-let-go';
import { requestWithValidatedRedirects } from '../../util/validated-axios';
import { broadcastDownloadUpdate } from './download-broadcast';
import type { DownloadsDatabase, DownloadTask } from './download-task';
import {
    answeredStatus,
    ArchiveCutError,
    getNetworkErrorCode,
    InterruptedTransferError,
    isRetainableNetworkCode,
    RefusedTransferError,
} from './download-transfer-errors';

/**
 * 3R-TELECHARGEMENT-COUPE-REPREND-LA-PLACE-F1: the provider keeps the newest
 * connection of an account and cuts the older one (measured on 30 Nov and
 * 22 Dec 2026). A parent who starts a film cuts the download; reconnected 1 s
 * later, it cut the parent, and so on. Hugo, 4 Oct 2026: « il faut pas que ça
 * coupe personne ». So the account is asked before a film's file is opened,
 * and the download waits while somebody has the place.
 */
export type Place = 'free' | 'full' | 'theirs' | 'unknown' | 'unreachable';

/** The row's word while it waits; the list says it in the app's language. */
export const WAITS_FOR_PLACE =
    'DOWNLOAD_WAITS_FOR_PLACE: The account is in use, it then starts on its own';

/** How often a full account is asked again (the old Aurora's « Me prévenir »). */
export const PLACE_CHECK_EVERY_MS = 30_000;
const ANSWER_TIMEOUT_MS = 10_000;
/**
 * A stream of this app's that stopped this lately is the place counted: nobody
 * had the time to come since. More than the 3 s a download paused for a film
 * waits after it (`PLAYBACK_PAUSE_RELEASE_DELAY_MS`).
 */
const JUST_STOPPED_MS = 10_000;
/** A pause or a cancel asked during a wait is heard within this. */
const WAIT_STEP_MS = 250;

/** What the account said, and when it was asked. */
interface PlacesSaid {
    readonly account: StreamAccount;
    readonly askedAt: number;
    readonly places: number;
    readonly taken: number;
    /** An answer before this one, in the same wait, was « full ». */
    readonly wasFull: boolean;
}

export function isStopped(task: DownloadTask): boolean {
    return !!task.cancelRequested || !!task.pauseRequested;
}

export async function waitUnlessStopped(
    task: DownloadTask,
    delayMs: number
): Promise<void> {
    let left = delayMs;
    do {
        await sleep(Math.min(left, WAIT_STEP_MS));
        left -= WAIT_STEP_MS;
    } while (left > 0 && !isStopped(task));
}

/**
 * Somebody has the account's place, now: what this app let go before is no
 * longer what the provider counts. Noted at once, never later: a film Hugo
 * closes meanwhile would be forgotten with it.
 */
function losePlace(task: DownloadTask): void {
    noteDownloadStop(task.url, true);
    task.hasPlace = false;
}

/**
 * Its last byte is here: a download leaves the place it had now, not once its
 * file is moved and its subtitles written, which may take minutes.
 */
export function leavePlace(task: DownloadTask): void {
    if (task.hasPlace) noteDownloadStop(task.url);
    task.hasPlace = false;
}

/** This download failed with `error`: is its place somebody else's? */
export function failedWithPlace(task: DownloadTask, error: unknown): void {
    if (losesPlace(task, error)) losePlace(task);
}

/**
 * Once this download failed with `error`, is the account's place somebody
 * else's? Cut while it was coming, or refused — unless the film is missing, or
 * the server broken: what the account counts next is then not this download,
 * and taking it for ours would cut whoever has it. Slowed and relaunched by
 * this app while it still received, it had its place.
 */
function losesPlace(task: DownloadTask, error: unknown): boolean {
    const status = answeredStatus(error);
    if (status !== undefined) {
        return status >= 400 && status < 500 && ![404, 410].includes(status);
    }
    if (error instanceof RefusedTransferError) return true;
    if (!task.hasPlace) return false;
    if (error instanceof InterruptedTransferError) return !error.letGo;
    return (
        error instanceof ArchiveCutError ||
        isRetainableNetworkCode(getNetworkErrorCode(error))
    );
}

/**
 * Before the first request: the places this app's own streams left, which the
 * provider still counts for some 5 min, are taken out. But an account may
 * never say more than its plan: Hugo's says « 1 » with two streams open
 * (measured on 22 Dec 2026). Exactly full, a film he closed a minute ago hides
 * the parent who came since: only a stream stopped just now is taken out, and
 * the download waits until the provider forgets the older ones
 * (3R-TELECHARGEMENT-APRES-UN-FILM-COUPE-UN-PARENT-F5).
 * Without an answer it starts, as a film does, except when a download has just
 * lost its place on this account: whoever took it may still have it.
 */
export function waitForPlaceToStart(
    db: DownloadsDatabase,
    task: DownloadTask
): Promise<Place> {
    return waitWhileFull(
        db,
        task,
        ({ account, askedAt, places, taken }) =>
            taken > places
                ? streamsLetGo(account)
                : streamsLetGo(account, askedAt, JUST_STOPPED_MS),
        placeLostLately
    );
}

/**
 * After a cut, nothing is taken out: the place may have gone to whoever cut
 * the download (`PlaceAfterCutService`, the same rule for a film). When nobody
 * came, the provider forgets the cut connection after 5 min: the download
 * waits that long at worst. `letGo`: this app closed it itself, so one of the
 * places counted is its own — until the account is full without it: somebody
 * came, and the provider then drops the older connection.
 */
export function waitForPlaceAfterCut(
    db: DownloadsDatabase,
    task: DownloadTask,
    letGo = false
): Promise<Place> {
    return waitWhileFull(db, task, ({ wasFull }) =>
        letGo && !wasFull ? 1 : 0
    );
}

/**
 * The account's last answer, never a full one unless the task was stopped. The
 * row waits like a queued one — nobody then counts it as holding a place —
 * and the queue does not go on: the next download would take the place.
 */
async function waitWhileFull(
    db: DownloadsDatabase,
    task: DownloadTask,
    /** How many of the places taken this app left. */
    ours: (said: PlacesSaid) => number,
    /** Without an answer, may somebody have the place? */
    taken: (account: StreamAccount) => boolean = () => false
): Promise<Place> {
    const account = xtreamAccountOfStream({
        streamUrl: task.url,
        userAgent: task.headers?.['User-Agent'],
    });
    if (!account) return 'unknown';

    let wasFull = false;
    const ask = () =>
        askPlace(task, account, (said) => ours({ ...said, wasFull }));
    let place = await ask();
    // Once it was full, no answer since says nothing of the place.
    while (
        place === 'full' ||
        place === 'theirs' ||
        (place === 'unreachable' && (wasFull || taken(account)))
    ) {
        const full = place !== 'unreachable';
        if (place === 'theirs') losePlace(task);
        if (isStopped(task)) return 'full';
        if (!task.waitsForPlace || (full && !wasFull)) {
            console.warn(
                `[Downloads] ${task.fileName}: ${full ? 'the account is in use' : 'the account does not answer'}, waits`
            );
            task.waitsForPlace = true;
            await tellRow(db, task, 'queued', full ? WAITS_FOR_PLACE : null);
        }
        wasFull ||= full;
        await waitUnlessStopped(task, PLACE_CHECK_EVERY_MS);
        if (isStopped(task)) return 'full';
        place = await ask();
    }
    if (task.waitsForPlace && !isStopped(task)) {
        task.waitsForPlace = false;
        await tellRow(db, task, 'downloading', null);
    }
    return place;
}

async function askPlace(
    task: DownloadTask,
    account: StreamAccount,
    ours: (said: Omit<PlacesSaid, 'wasFull'>) => number
): Promise<Place> {
    const url = new URL(`${account.serverUrl}/player_api.php`);
    url.searchParams.set('username', account.username);
    url.searchParams.set('password', account.password);
    // What a pause or a cancel aborts.
    const abort = new AbortController();
    task.abortController = abort;
    const askedAt = Date.now();
    try {
        const { data, status } = await requestWithValidatedRedirects<{
            user_info?: { active_cons?: unknown; max_connections?: unknown };
        } | null>(
            url.href,
            {
                method: 'GET',
                headers: {
                    'User-Agent':
                        account.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT,
                    Accept: 'application/json',
                },
                timeout: ANSWER_TIMEOUT_MS,
                signal: abort.signal,
                validateStatus: () => true,
            },
            { allowPrivateNetworks: true }
        );
        if (status >= 500) return 'unreachable';
        const taken = count(data?.user_info?.active_cons);
        const places = count(data?.user_info?.max_connections);
        // A plan that does not say its places, or how many are taken.
        if (taken === null || !places) return 'unknown';
        const own = ours({ account, askedAt, places, taken });
        const reading = streamsReading(account);
        if (Math.max(taken - own, reading) < places) return 'free';
        // Hugo's own film has it: nobody took it.
        if (reading >= places) return 'full';
        // What was not taken out, a film Hugo closed, may be what fills it, and
        // nobody else.
        return own > 0 || taken - streamsLetGo(account) >= places
            ? 'theirs'
            : 'full';
    } catch {
        return 'unreachable';
    }
}

/** `"2"` → 2; missing or not a number → `null`. */
function count(value: unknown): number | null {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isNaN(parsed) ? null : Math.max(0, parsed);
}

async function tellRow(
    db: DownloadsDatabase,
    task: DownloadTask,
    status: 'downloading' | 'queued',
    errorMessage: string | null
): Promise<void> {
    await db
        .update(schema.downloads)
        .set({ errorMessage, status, updatedAt: sql`CURRENT_TIMESTAMP` })
        .where(eq(schema.downloads.id, task.id));
    broadcastDownloadUpdate();
}
