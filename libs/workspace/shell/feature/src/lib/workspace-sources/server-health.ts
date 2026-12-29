import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    accountBackupCount,
    AccountFacts,
    accountInitials,
    AccountTimeLeft,
    accountTimeLeft,
    compareByUrgency,
    isUrgent,
} from './account-poster';

/**
 * « Santé des serveurs » (4-19, the mock-up's A, chosen by Hugo on 16 Dec
 * 2026 at 16:38, his go on 18 Dec at 02:09): from two accounts, each account,
 * its servers, their answer, its connections, its days left — the one that
 * goes wrong first, and why in plain words on its own line.
 *
 * Pure: the answers and the clock come from the caller.
 */

/** From two accounts: with one, the poster above already says it all. */
export const SERVER_HEALTH_MIN_ACCOUNTS = 2;

/** An answer that takes this long is « lent » (amber). */
export const SLOW_SERVER_MS = 2_000;

/** One backup's answer: its time, `null` when it stayed silent. */
export interface BackupAnswer {
    readonly url: string;
    readonly latencyMs: number | null;
}

export type ServerTone = 'ok' | 'slow' | 'down' | 'unknown';

export type HealthAvatarTone = 'open' | 'blue' | 'amber' | 'grey';

/** A key under `WORKSPACE.SOURCES.ACCOUNT.HEALTH_`, and its numbers. */
export interface HealthText {
    readonly key: string;
    readonly params?: Readonly<Record<string, number>>;
}

export interface ServerHealthRow {
    readonly account: PlaylistMeta;
    readonly title: string;
    readonly initials: string;
    readonly avatar: HealthAvatarTone;
    /** The account on the poster. */
    readonly open: boolean;
    readonly left: AccountTimeLeft;
    /** Its days in red: under two weeks, or over. */
    readonly urgent: boolean;
    /** Over, disabled or silent: this says why, in place of the servers. */
    readonly cause: HealthText | null;
    readonly main: { readonly tone: ServerTone; readonly text: HealthText };
    readonly backups: {
        readonly tones: readonly ServerTone[];
        readonly text: HealthText;
    } | null;
    readonly latencyMs: number | null;
    readonly connections: string | null;
    /** The account plays: its speed can be measured. */
    readonly usable: boolean;
}

function toneOf(latencyMs: number | null): ServerTone {
    if (latencyMs === null) return 'down';
    return latencyMs >= SLOW_SERVER_MS ? 'slow' : 'ok';
}

function causeOf(left: AccountTimeLeft, backups: number): HealthText | null {
    switch (left.kind) {
        case 'expired':
            return { key: 'CAUSE_EXPIRED' };
        case 'disabled':
            return { key: 'CAUSE_DISABLED' };
        case 'unreachable':
            return backups > 0
                ? { key: 'CAUSE_ALL_DOWN', params: { count: backups + 1 } }
                : { key: 'CAUSE_DOWN' };
        default:
            return null;
    }
}

function mainServer(facts: AccountFacts): ServerHealthRow['main'] {
    if (facts.reach === 'checking') {
        return { tone: 'unknown', text: { key: 'MAIN' } };
    }
    // The answer came from a backup: the principal itself stayed silent.
    if (facts.servedByBackup) {
        return { tone: 'down', text: { key: 'MAIN_DOWN' } };
    }
    // A portal gives no time: it answered, that is all that is known.
    const tone = facts.latencyMs === null ? 'ok' : toneOf(facts.latencyMs);
    return { tone, text: { key: tone === 'slow' ? 'MAIN_SLOW' : 'MAIN' } };
}

/**
 * The backups' dots and their words: « secours », « secours lent », « 2 de
 * secours », « 2 de secours, 1 muet »; grey, « pas testé », until asked.
 */
function backupServers(
    count: number,
    answers: readonly BackupAnswer[] | null
): ServerHealthRow['backups'] {
    if (count === 0) return null;
    if (!answers) {
        return {
            tones: Array.from({ length: count }, () => 'unknown' as const),
            text:
                count === 1
                    ? { key: 'BACKUP_UNTESTED' }
                    : { key: 'BACKUPS_UNTESTED', params: { count } },
        };
    }
    const tones = answers.map(({ latencyMs }) => toneOf(latencyMs));
    const down = tones.filter((tone) => tone === 'down').length;
    const slow = tones.filter((tone) => tone === 'slow').length;
    if (tones.length === 1) {
        return {
            tones,
            text: {
                key: down ? 'BACKUP_DOWN' : slow ? 'BACKUP_SLOW' : 'BACKUP',
            },
        };
    }
    const all = tones.length;
    if (down > 0) {
        return {
            tones,
            text: {
                key: down === 1 ? 'BACKUPS_ONE_DOWN' : 'BACKUPS_DOWN',
                params: { count: all, down },
            },
        };
    }
    if (slow > 0) {
        return {
            tones,
            text: {
                key: slow === 1 ? 'BACKUPS_ONE_SLOW' : 'BACKUPS_SLOW',
                params: { count: all, slow },
            },
        };
    }
    return { tones, text: { key: 'BACKUPS', params: { count: all } } };
}

/** The time of the server that serves: the quickest backup when it is one. */
function responseMs(
    facts: AccountFacts,
    answers: readonly BackupAnswer[] | null
): number | null {
    if (!facts.servedByBackup) return facts.latencyMs;
    // The account's own read waited for the principal first: too long a time.
    const times = (answers ?? [])
        .map(({ latencyMs }) => latencyMs)
        .filter((time): time is number => time !== null);
    return times.length > 0 ? Math.min(...times) : facts.latencyMs;
}

/** The table's rows, the account that goes wrong first, as the cards. */
export function serverHealthRows(
    accounts: readonly PlaylistMeta[],
    openId: string | null,
    factsOf: (account: PlaylistMeta) => AccountFacts,
    answersOf: (account: PlaylistMeta) => readonly BackupAnswer[] | null,
    nowMs: number
): ServerHealthRow[] {
    // The cards' colours: blue, amber, blue… among those that still play.
    let toned = 0;
    return accounts
        .map((account) => {
            const facts = factsOf(account);
            return {
                account,
                title: account.title,
                facts,
                left: accountTimeLeft(facts, nowMs),
            };
        })
        .sort(compareByUrgency)
        .map(({ account, title, facts, left }) => {
            const open = account._id === openId;
            const ended = left.kind === 'expired' || left.kind === 'disabled';
            const avatar: HealthAvatarTone = ended
                ? 'grey'
                : open
                  ? 'open'
                  : toned++ % 2 === 0
                    ? 'blue'
                    : 'amber';
            const backups = accountBackupCount(account);
            const answers = backups > 0 ? answersOf(account) : null;
            // A date read last time is no answer yet: nothing to measure.
            const usable =
                facts.reach === 'ok' &&
                ['active', 'overdue', 'no-date'].includes(left.kind);
            const { connections } = facts;
            return {
                account,
                title,
                initials: accountInitials(title),
                avatar,
                open,
                left,
                urgent: ended || isUrgent(left),
                cause: causeOf(left, backups),
                main: mainServer(facts),
                backups: backupServers(backups, answers),
                latencyMs: usable ? responseMs(facts, answers) : null,
                connections:
                    usable && connections
                        ? connections.max > 0
                            ? `${connections.active} / ${connections.max}`
                            : `${connections.active}`
                        : null,
                usable,
            };
        });
}

/** Whole minutes since the oldest read; null before any. */
export function minutesSince(
    times: readonly (number | null)[],
    nowMs: number
): number | null {
    const read = times.filter((time): time is number => time !== null);
    if (read.length === 0) return null;
    return Math.max(0, Math.floor((nowMs - Math.min(...read)) / 60_000));
}
