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
 * DEFAUT-TELECHARGEMENT-ATTEND-LE-COMPTE (Hugo, 24 Dec 2026: « je pourrais dl
 * meme si quelqu'un estdessus »): a download starts, and goes on after a cut,
 * whoever is on the account. The provider keeps its newest connection and cuts
 * the older one (measured on 30 Nov and 22 Dec 2026), so it may cut them: his
 * choice, for the downloads alone — a film still asks first (« Compte plein »).
 *
 * What it never cuts is what he watches himself, here or on his phone (C226 b,
 * idea 146): it waits for that alone.
 */

/** The row's word while it waits; the list says it in the app's language. */
export const WAITS_FOR_PLACE =
    'DOWNLOAD_WAITS_FOR_PLACE: Something plays on the account, it then starts on its own';

/** How often it looks again whether his film still has the place. */
export const PLACE_CHECK_EVERY_MS = 30_000;
const ANSWER_TIMEOUT_MS = 10_000;
/** A pause or a cancel asked during a wait is heard within this. */
const WAIT_STEP_MS = 250;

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

/** Somebody has the account's place: « Compte plein » must not take it for ours. */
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

/** The account it downloads from; none for a link of no account. */
const accountOf = (task: DownloadTask): StreamAccount | null =>
    xtreamAccountOfStream({
        streamUrl: task.url,
        userAgent: task.headers?.['User-Agent'],
    });

/**
 * DEFAUT-TELECHARGEMENT-EN-FILE-ANCIENNE-ADRESSE: a download holds its address
 * in memory from its click on, and may wait for hours. When he changes his
 * account meanwhile, its row follows (`moveDownloadAddresses`): here the task
 * follows its row, or a whole season asks the former account, one failure
 * after the other. The validator spoke for the former address, and so did the
 * place. A row that cannot be read leaves the task as it is.
 */
export async function followRowAddress(
    db: DownloadsDatabase,
    task: DownloadTask
): Promise<void> {
    try {
        const [row] = await db
            .select({ url: schema.downloads.url })
            .from(schema.downloads)
            .where(eq(schema.downloads.id, task.id))
            .limit(1);
        if (!row?.url || row.url === task.url) return;
        leavePlace(task);
        task.url = row.url;
        task.resumeValidator = null;
    } catch {
        // As without an order to read (`takeNextQueued`): it goes on.
    }
}

/**
 * Cut or refused, until it is back, the row waits like a queued one. Still
 * « downloading », a film he starts meanwhile would take the place of whoever
 * cut it for this download's, and cut them without « Compte plein ». The page
 * hears of the place lost with that change of the row.
 */
export async function tellPlaceLost(
    db: DownloadsDatabase,
    task: DownloadTask
): Promise<void> {
    if (!accountOf(task)) return;
    task.waitsForPlace = true;
    await tellRow(db, task, 'queued', null);
}

/**
 * Before a film's file is opened, the first time or after a cut. The row waits
 * like a queued one — nobody then counts it as holding a place — and the queue
 * does not go on: the next download would take the place.
 */
export async function waitForHisFilm(
    db: DownloadsDatabase,
    task: DownloadTask
): Promise<void> {
    let told = false;
    while (!isStopped(task) && (await hisFilmHasThePlace(db, task))) {
        if (isStopped(task)) return;
        if (!told) {
            console.warn(
                `[Downloads] ${task.fileName}: something plays on its account, waits`
            );
            told = true;
            task.waitsForPlace = true;
            await tellRow(db, task, 'queued', WAITS_FOR_PLACE);
        }
        await waitUnlessStopped(task, PLACE_CHECK_EVERY_MS);
    }
    if (task.waitsForPlace && !isStopped(task)) {
        task.waitsForPlace = false;
        await tellRow(db, task, 'downloading', null);
    }
}

/**
 * Nothing of his plays there: no, and nothing is asked. Otherwise the plan says
 * whether it has another place; without an answer, his film is not risked. A
 * plan that does not say its places never makes a download wait. The account is
 * the one of now, at each look: he may have changed it during the wait.
 */
async function hisFilmHasThePlace(
    db: DownloadsDatabase,
    task: DownloadTask
): Promise<boolean> {
    await followRowAddress(db, task);
    const account = accountOf(task);
    if (!account || streamsReading(account) === 0) return false;
    const places = await askPlaces(task, account);
    // Counted once it answered, which may take 10 s.
    return streamsReading(account) >= places;
}

/**
 * The places of the plan: all when the account does not say them, 1 when
 * nothing of the account comes back (no answer, an error, a page).
 */
async function askPlaces(
    task: DownloadTask,
    account: StreamAccount
): Promise<number> {
    const url = new URL(`${account.serverUrl}/player_api.php`);
    url.searchParams.set('username', account.username);
    url.searchParams.set('password', account.password);
    // What a pause or a cancel aborts.
    const abort = new AbortController();
    task.abortController = abort;
    try {
        const { data } = await requestWithValidatedRedirects<{
            user_info?: { max_connections?: unknown };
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
        if (!data?.user_info) return 1;
        const places = Number.parseInt(
            String(data.user_info.max_connections ?? ''),
            10
        );
        return places > 0 ? places : Number.POSITIVE_INFINITY;
    } catch {
        return 1;
    }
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
