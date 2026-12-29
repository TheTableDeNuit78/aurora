import type {
    PlaylistUrlProbe,
    XtreamConnectionTestResult,
} from '@iptvnator/services';
import {
    createRandomId,
    normalizeXtreamServerUrl,
    parseXtreamBackupServerUrls,
    Playlist,
    XTREAM_CONTENT_TYPES,
} from '@iptvnator/shared/interfaces';

/** The welcome's two ways in (3B-BIENVENUE-MAQUETTE). */
export type WelcomeKind = 'xtream' | 'm3u';
export type WelcomeCheckState = 'todo' | 'pending' | 'ok' | 'fail';

/**
 * A text shown piece by piece: a translation key, or what is never
 * translated (a number of ms, a date, « (HTTP 403) »).
 */
export interface WelcomeTextPart {
    readonly key?: string;
    readonly text?: string;
}

export interface WelcomeCheckLine {
    /** The `data-test-id`, `welcome-check-<id>`. */
    readonly id: string;
    readonly titleKey: string;
    readonly state: WelcomeCheckState;
    readonly detail: readonly WelcomeTextPart[];
}

/** What the server line knows: from the address probe or the access test. */
export type WelcomeServerOutcome =
    { state: 'ok'; ms: number } | { state: 'fail' };

export type WelcomeListProbe =
    | { state: 'idle' }
    | { state: 'pending' }
    /** No check on this platform (the PWA): the list is checked when added. */
    | { state: 'none' }
    | { state: 'fail' }
    | ({ state: 'done' } & Partial<PlaylistUrlProbe>);

const K = 'WELCOME.ACCOUNT.';
/** The delay after the last key typed, before any request. */
export const WELCOME_CHECK_DELAY_MS = 600;
export const WELCOME_URL_PATTERN = /^\s*https?:\/\/[^ "]+\s*$/;

const key = (name: string): WelcomeTextPart => ({ key: K + name });

/** A complete http(s) Xtream address, normalized; `null` while typed. */
export function readXtreamServerUrl(value: string | null): string | null {
    if (!value || !WELCOME_URL_PATTERN.test(value)) return null;
    try {
        return normalizeXtreamServerUrl(value);
    } catch {
        return null;
    }
}

/** A complete http(s) list address; `null` while typed. */
export function readListUrl(value: string | null): string | null {
    if (!value || !WELCOME_URL_PATTERN.test(value)) return null;
    try {
        return new URL(value.trim()).hostname ? value.trim() : null;
    } catch {
        return null;
    }
}

/** Nothing answered at that address (`http`: a server answered, refusing). */
export function isUnreachableFailure(kind: string | undefined): boolean {
    return kind === 'connection' || kind === 'tls' || kind === 'unknown';
}

export function serverOutcomeFromProbe(
    response:
        { connectionFailure?: { kind?: string } | null } | null | undefined,
    ms: number
): WelcomeServerOutcome {
    return isUnreachableFailure(response?.connectionFailure?.kind)
        ? { state: 'fail' }
        : { state: 'ok', ms };
}

export function serverOutcomeFromAccess(
    result: XtreamConnectionTestResult,
    ms: number
): WelcomeServerOutcome {
    return isUnreachableFailure(result.failure?.kind)
        ? { state: 'fail' }
        : { state: 'ok', ms };
}

function msPart(ms: number | undefined): WelcomeTextPart[] {
    return typeof ms === 'number' ? [key('IN'), { text: `${ms} ms` }] : [];
}

export function xtreamServerLine(
    outcome: WelcomeServerOutcome | null,
    pending: boolean
): WelcomeCheckLine {
    const line = { id: 'server', titleKey: K + 'CHECK_SERVER' };
    if (outcome?.state === 'ok')
        return { ...line, state: 'ok', detail: msPart(outcome.ms) };
    if (outcome?.state === 'fail')
        return { ...line, state: 'fail', detail: [key('SILENT')] };
    return pending
        ? { ...line, state: 'pending', detail: [key('CHECKING')] }
        : { ...line, state: 'todo', detail: [key('CHECK_SERVER_TODO')] };
}

/** The access line; a server that does not answer leaves it to do. */
export function xtreamAccessLine(
    result: XtreamConnectionTestResult | null,
    testing: boolean
): WelcomeCheckLine {
    const line = { id: 'access', titleKey: K + 'CHECK_ACCESS' };
    if (testing)
        return { ...line, state: 'pending', detail: [key('CHECKING')] };
    if (!result || isUnreachableFailure(result.failure?.kind))
        return { ...line, state: 'todo', detail: [key('CHECK_ACCESS_TODO')] };
    if (result.failure?.kind === 'http')
        return {
            ...line,
            state: 'fail',
            detail: [
                key('REFUSED'),
                ...(result.failure.status
                    ? [{ text: `(HTTP ${result.failure.status})` }]
                    : []),
            ],
        };
    return result.status === 'active' || result.status === 'expired'
        ? { ...line, state: 'ok', detail: [key('ACCEPTED')] }
        : { ...line, state: 'fail', detail: [key('REFUSED')] };
}

export function xtreamSubscriptionLine(
    result: XtreamConnectionTestResult | null,
    formatDate: (ms: number) => string
): WelcomeCheckLine {
    const line = { id: 'subscription', titleKey: K + 'CHECK_SUBSCRIPTION' };
    const account = result?.account;
    if (result?.status === 'expired' && !result.failure)
        return {
            ...line,
            state: 'fail',
            detail:
                account?.expiresAt !== undefined
                    ? [
                          key('EXPIRED_ON'),
                          { text: formatDate(account.expiresAt) },
                      ]
                    : [key('EXPIRED')],
        };
    if (result?.status !== 'active' || result.failure)
        return {
            ...line,
            state: 'todo',
            detail: [key('CHECK_SUBSCRIPTION_TODO')],
        };
    const detail: WelcomeTextPart[] = [];
    if (account?.expiresAt !== undefined)
        detail.push(
            // Accepted past its date: it can be added, the date is told.
            key(account.expiresAt < Date.now() ? 'ACTIVE_PAST' : 'UNTIL'),
            { text: formatDate(account.expiresAt) }
        );
    if (account?.maxConnections !== undefined) {
        if (detail.length) detail.push({ text: '·' });
        detail.push(
            { text: String(account.maxConnections) },
            key(account.maxConnections === 1 ? 'CONNECTION' : 'CONNECTIONS')
        );
    }
    return {
        ...line,
        state: 'ok',
        detail: detail.length ? detail : [key('ACTIVE')],
    };
}

export function catalogLine(): WelcomeCheckLine {
    return {
        id: 'catalog',
        titleKey: K + 'CHECK_CATALOG',
        state: 'todo',
        detail: [key('CHECK_CATALOG_TODO')],
    };
}

/** The message under the Xtream fields, `null` when nothing is wrong. */
export function xtreamError(
    outcome: WelcomeServerOutcome | null,
    result: XtreamConnectionTestResult | null
): WelcomeTextPart[] | null {
    if (outcome?.state === 'fail') return [key('ERROR_SERVER')];
    if (!result) return null;
    if (isUnreachableFailure(result.failure?.kind))
        return [key('ERROR_SERVER')];
    if (result.failure?.kind === 'http') return [key('ERROR_HTTP')];
    if (result.status === 'expired') return [key('ERROR_EXPIRED')];
    return result.status === 'active' ? null : [key('ERROR_CREDENTIALS')];
}

/** The account itself refused (not a server that does not answer). */
export function xtreamAccessRefused(
    result: XtreamConnectionTestResult | null
): boolean {
    return xtreamAccessLine(result, false).state === 'fail';
}

const isSuccess = (status: number | undefined) =>
    typeof status === 'number' && status >= 200 && status < 300;

export function m3uListLine(probe: WelcomeListProbe): WelcomeCheckLine {
    const line = { id: 'list', titleKey: K + 'CHECK_LIST' };
    switch (probe.state) {
        case 'done':
            return { ...line, state: 'ok', detail: msPart(probe.ms) };
        case 'fail':
            return { ...line, state: 'fail', detail: [key('SILENT')] };
        case 'pending':
            return { ...line, state: 'pending', detail: [key('CHECKING')] };
        case 'none':
            return { ...line, state: 'todo', detail: [key('CHECKED_AT_ADD')] };
        default:
            return { ...line, state: 'todo', detail: [key('CHECK_LIST_TODO')] };
    }
}

export function m3uFormatLine(probe: WelcomeListProbe): WelcomeCheckLine {
    const line = { id: 'm3u', titleKey: K + 'CHECK_M3U' };
    if (probe.state === 'none')
        return { ...line, state: 'todo', detail: [key('CHECKED_AT_ADD')] };
    if (probe.state !== 'done')
        return { ...line, state: 'todo', detail: [key('CHECK_M3U_TODO')] };
    if (!isSuccess(probe.status))
        return {
            ...line,
            state: 'fail',
            detail: [key('LIST_REFUSED'), { text: `(HTTP ${probe.status})` }],
        };
    return probe.isM3u === true
        ? { ...line, state: 'ok', detail: [key('CHECK_M3U_OK')] }
        : { ...line, state: 'fail', detail: [key('NOT_M3U')] };
}

export function m3uChannelsLine(
    pending: boolean,
    errorKey: string | null
): WelcomeCheckLine {
    const line = { id: 'channels', titleKey: K + 'CHECK_CHANNELS' };
    if (pending)
        return { ...line, state: 'pending', detail: [key('CHANNELS_READING')] };
    return errorKey
        ? { ...line, state: 'fail', detail: [{ key: errorKey }] }
        : { ...line, state: 'todo', detail: [key('CHECK_CHANNELS_TODO')] };
}

/** The message under the list fields, `null` when nothing is wrong. */
export function m3uProbeError(
    probe: WelcomeListProbe
): WelcomeTextPart[] | null {
    if (probe.state === 'fail') return [key('ERROR_SERVER')];
    if (probe.state !== 'done') return null;
    if (isSuccess(probe.status))
        return probe.isM3u === true ? null : [key('ERROR_NOT_M3U')];
    return [401, 403, 404, 413].indexOf(probe.status ?? 0) >= 0
        ? [{ key: `HOME.URL_UPLOAD.ERROR_${probe.status}` }]
        : [key('ERROR_LIST_HTTP'), { text: `(HTTP ${probe.status})` }];
}

export interface WelcomeXtreamDraft {
    serverUrl: string;
    username: string;
    password: string;
    title: string;
    backupServerUrlsText: string;
}

/**
 * The account, exactly as the Xtream import adds it (xtream-code-import
 * `addPlaylist`); an empty name takes the server's host.
 */
export function buildWelcomeXtreamPlaylist(
    draft: WelcomeXtreamDraft
): Playlist | null {
    let serverUrl: string;
    try {
        serverUrl = normalizeXtreamServerUrl(draft.serverUrl);
    } catch {
        return null;
    }
    const backups = parseXtreamBackupServerUrls(
        draft.backupServerUrlsText,
        serverUrl
    ).urls;
    return {
        _id: createRandomId(),
        title: draft.title.trim() || new URL(serverUrl).hostname,
        password: draft.password.trim(),
        username: draft.username.trim(),
        serverUrl,
        userAgent: undefined,
        importDate: new Date().toISOString(),
        xtreamContentTypes: [...XTREAM_CONTENT_TYPES],
        ...(backups.length ? { backupServerUrls: backups } : {}),
    } as Playlist;
}

/** « 14 mars 2027 » in the app's language. */
export function formatWelcomeDate(ms: number, locale: string): string {
    const options: Intl.DateTimeFormatOptions = {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    };
    try {
        return new Intl.DateTimeFormat(locale, options).format(ms);
    } catch {
        return new Intl.DateTimeFormat('fr', options).format(ms);
    }
}
