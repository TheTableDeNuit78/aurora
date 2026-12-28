import {
    ACCOUNT_WARNING_DAYS,
    accountDaysLeft,
    isStalkerAccountPlaylist,
    isXtreamAccountPlaylist,
    PlaylistMeta,
    xtreamServerCandidates,
} from '@iptvnator/shared/interfaces';

/**
 * T19 « Comptes », the mock-up Hugo validated on 17 Nov 2026 at 13:22
 * (`notes/maquettes-validees/comptes.html`, Idée 6): the open account as a
 * poster — the time left in very large type, the date it ends, a timeline
 * from today to that date with the day Aurora warns —, then its connections
 * and its server; the other accounts as small cards, most urgent first.
 *
 * Pure: the provider's answer and the clock come from the caller. Nothing here
 * is invented: backup servers only when the account lists some (C96-2 B), no
 * date when the provider gives none.
 */

/** From this many days left, the poster counts in months (the old Aurora's rule). */
export const ACCOUNT_MONTHS_FROM_DAYS = 60;

/**
 * A card's days turn red under this many: the mock-up draws « 9 jours » red
 * and « 225 jours » plain. Two weeks: the warning's week, plus one.
 */
export const ACCOUNT_URGENT_DAYS = 14;

/** What the provider answered for one account, or that it is being read. */
export interface AccountFacts {
    readonly reach: 'checking' | 'ok' | 'unreachable';
    /**
     * Unix seconds; null when the provider gives no date. While `checking`,
     * the date read last time, if any.
     */
    readonly expiresAtSeconds: number | null;
    /** The provider says expired (with or without a date). */
    readonly reportedExpired: boolean;
    /** The provider says banned or disabled. */
    readonly disabled: boolean;
    /** `active_cons` / `max_connections` (0: the provider does not say). */
    readonly connections: {
        readonly active: number;
        readonly max: number;
    } | null;
    /** How long the account's answer took, in ms. */
    readonly latencyMs: number | null;
    /** C96-2 B: the principal was silent and a backup answered. */
    readonly servedByBackup?: boolean;
}

/** The « Serveur » box: its big value and the key of the line under it. */
export interface AccountServerLine {
    readonly value: string;
    readonly key: string;
    readonly params?: { readonly count: number };
}

/** An Xtream account's usable backups (C96-2 B); a portal has none. */
export function accountBackupCount(playlist: PlaylistMeta): number {
    if (!isXtreamAccountPlaylist(playlist)) return 0;
    return xtreamServerCandidates(
        playlist.serverUrl,
        playlist.backupServerUrls
    ).slice(1).length;
}

/**
 * What the « Serveur » box says: the time the answer took, then whether the
 * server answers — with backups, which one (« le principal répond · 2 de
 * secours », the mock-up's words).
 */
export function accountServerLine(
    facts: AccountFacts,
    backups: number
): AccountServerLine {
    if (facts.reach === 'checking') {
        return { value: '…', key: 'SERVER_CHECKING' };
    }
    if (facts.reach === 'unreachable') {
        return backups > 0
            ? {
                  value: '—',
                  key: 'SERVER_ALL_DOWN',
                  params: { count: backups + 1 },
              }
            : { value: '—', key: 'SERVER_DOWN' };
    }
    const value = facts.latencyMs === null ? '—' : `${facts.latencyMs} ms`;
    if (backups === 0) return { value, key: 'SERVER_ANSWERS' };
    if (facts.servedByBackup) return { value, key: 'SERVER_BACKUP_ANSWERS' };
    return backups === 1
        ? { value, key: 'SERVER_MAIN_ANSWERS_BACKUPS_ONE' }
        : {
              value,
              key: 'SERVER_MAIN_ANSWERS_BACKUPS_OTHER',
              params: { count: backups },
          };
}

export const CHECKING_FACTS: AccountFacts = {
    reach: 'checking',
    expiresAtSeconds: null,
    reportedExpired: false,
    disabled: false,
    connections: null,
    latencyMs: null,
};

export type AccountTimeLeft =
    | { readonly kind: 'checking' }
    | { readonly kind: 'unreachable' }
    | { readonly kind: 'disabled' }
    | { readonly kind: 'expired'; readonly since: Date | null }
    /** Its date gone by, and its provider still accepts it: it plays. */
    | { readonly kind: 'overdue'; readonly since: Date }
    | { readonly kind: 'no-date' }
    | { readonly kind: 'active'; readonly days: number; readonly ends: Date };

/** Days left, counted as the Home badge counts them (a started day counts). */
export function accountTimeLeft(
    facts: AccountFacts,
    nowMs: number
): AccountTimeLeft {
    if (facts.reach === 'unreachable') return { kind: 'unreachable' };
    if (facts.disabled) return { kind: 'disabled' };
    const at = facts.expiresAtSeconds;
    const ends = at !== null && at > 0 ? new Date(at * 1000) : null;
    if (facts.reach === 'checking') {
        // The date read last time. One gone by since says nothing: the
        // account may have been renewed.
        const kept = at === null ? 0 : accountDaysLeft(at, nowMs);
        return ends && kept > 0
            ? { kind: 'active', days: kept, ends }
            : { kind: 'checking' };
    }
    if (facts.reportedExpired) return { kind: 'expired', since: ends };
    if (!ends || at === null) return { kind: 'no-date' };
    const days = accountDaysLeft(at, nowMs);
    if (days <= 0) return { kind: 'overdue', since: ends };
    return { kind: 'active', days, ends };
}

/**
 * What the pill says: a date read last time shows at once, « Actif » waits
 * for the provider's answer.
 */
export function accountPill(
    facts: AccountFacts,
    left: AccountTimeLeft
): AccountTimeLeft {
    return facts.reach === 'checking' ? { kind: 'checking' } : left;
}

export type AccountState = 'ok' | 'ko' | 'neutral';

/** The pill: green while it plays, red when it cannot, grey while read. */
export function accountState(left: AccountTimeLeft): AccountState {
    switch (left.kind) {
        case 'active':
        case 'overdue':
        case 'no-date':
            return 'ok';
        case 'checking':
            return 'neutral';
        default:
            return 'ko';
    }
}

/** The very large line: « 4 mois. », « 12 jours. », « 1 jour. », « Expiré. »… */
export type AccountBigLine =
    | { readonly key: 'MONTHS' | 'DAYS'; readonly count: number }
    | {
          readonly key:
              | 'CHECKING'
              | 'UNREACHABLE'
              | 'DISABLED'
              | 'EXPIRED'
              | 'OVERDUE'
              | 'NO_DATE';
      };

export function accountBigLine(left: AccountTimeLeft): AccountBigLine {
    switch (left.kind) {
        case 'active':
            return left.days >= ACCOUNT_MONTHS_FROM_DAYS
                ? { key: 'MONTHS', count: Math.round(left.days / 30) }
                : { key: 'DAYS', count: left.days };
        case 'checking':
            return { key: 'CHECKING' };
        case 'unreachable':
            return { key: 'UNREACHABLE' };
        case 'disabled':
            return { key: 'DISABLED' };
        case 'expired':
            return { key: 'EXPIRED' };
        case 'overdue':
            return { key: 'OVERDUE' };
        case 'no-date':
            return { key: 'NO_DATE' };
    }
}

/**
 * The timeline runs from today (left) to the end (right); Aurora's warning
 * sits `ACCOUNT_WARNING_DAYS` before the end. Null without a date
 * ahead; no mark once the warning day has come, nor for an account the home
 * page never asks (`warned` false: a Stalker portal) — it would promise a
 * warning that never comes (`dashboard-provider-notice.component.ts`).
 */
export function accountTimeline(
    left: AccountTimeLeft,
    warned = true
): {
    readonly warnAtPercent: number | null;
    readonly warningDays: number;
} | null {
    if (left.kind !== 'active') return null;
    const warningDays = ACCOUNT_WARNING_DAYS;
    if (!warned || left.days <= warningDays)
        return { warnAtPercent: null, warningDays };
    const percent = ((left.days - warningDays) / left.days) * 100;
    return { warnAtPercent: Math.round(percent * 10) / 10, warningDays };
}

/** The connections box: « 1 / 1 » and what it means. */
export type AccountConnectionsLine =
    | {
          readonly value: string;
          readonly detail: 'ONLY_ONE' | 'ALL_TAKEN' | 'NO_LIMIT';
      }
    | {
          readonly value: string;
          readonly detail: 'FREE';
          readonly free: number;
      };

export function accountConnectionsLine(
    connections: AccountFacts['connections']
): AccountConnectionsLine | null {
    if (!connections) return null;
    const { active, max } = connections;
    if (max <= 0) return { value: `${active}`, detail: 'NO_LIMIT' };
    const value = `${active} / ${max}`;
    if (max === 1) return { value, detail: 'ONLY_ONE' };
    if (active >= max) return { value, detail: 'ALL_TAKEN' };
    return { value, detail: 'FREE', free: max - active };
}

/**
 * The cards, most urgent first: expired or unusable, then past their date
 * but still accepted, then the fewest days left, then the accounts without a
 * date, then those still being read; the name breaks ties so the order holds
 * from one visit to the next.
 */
export function compareByUrgency(
    a: { readonly title: string; readonly left: AccountTimeLeft },
    b: { readonly title: string; readonly left: AccountTimeLeft }
): number {
    const rank = (left: AccountTimeLeft): number => {
        switch (left.kind) {
            case 'expired':
            case 'disabled':
            case 'unreachable':
                return 0;
            case 'overdue':
                return 1;
            case 'active':
                return 2;
            case 'no-date':
                return 3;
            case 'checking':
                return 4;
        }
    };
    const byRank = rank(a.left) - rank(b.left);
    if (byRank !== 0) return byRank;
    if (a.left.kind === 'active' && b.left.kind === 'active') {
        const byDays = a.left.days - b.left.days;
        if (byDays !== 0) return byDays;
    }
    return a.title.localeCompare(b.title);
}

/** A card's days are red under {@link ACCOUNT_URGENT_DAYS}, or past the date. */
export function isUrgent(left: AccountTimeLeft): boolean {
    return (
        left.kind === 'overdue' ||
        (left.kind === 'active' && left.days < ACCOUNT_URGENT_DAYS)
    );
}

/** Two letters for a card's avatar: « Salon » → « SA », « Mon compte » → « MC ». */
export function accountInitials(title: string): string {
    const words = title
        .trim()
        .split(/[\s\-_.]+/u)
        .filter((word) => /[\p{L}\p{N}]/u.test(word));
    if (words.length === 0) return '?';
    const letters =
        words.length > 1
            ? [...words[0]][0] + [...words[1]][0]
            : [...words[0]].slice(0, 2).join('');
    return letters.toLocaleUpperCase();
}

/** An Xtream or Stalker account; an M3U playlist is not one. */
export function isAccount(playlist: PlaylistMeta): boolean {
    return (
        isXtreamAccountPlaylist(playlist) || isStalkerAccountPlaylist(playlist)
    );
}

/**
 * The « Comptes » tab draws the poster as soon as there is one account;
 * « Playlists M3U » never does.
 */
export function showsAccountPoster(
    playlists: readonly PlaylistMeta[],
    typeFilter: string
): boolean {
    return typeFilter !== 'm3u' && playlists.some(isAccount);
}

/**
 * « Votre abonnement est actif jusqu’au <b>1er février 2027</b>. » in its
 * three parts, so the date is bold without binding HTML; a sentence without
 * `<b>` stays whole.
 */
export function splitBold(text: string): {
    readonly before: string;
    readonly bold: string;
    readonly after: string;
} {
    const match = /^([\s\S]*?)<b>([\s\S]*?)<\/b>([\s\S]*)$/u.exec(text);
    return match
        ? { before: match[1], bold: match[2], after: match[3] }
        : { before: text, bold: '', after: '' };
}
