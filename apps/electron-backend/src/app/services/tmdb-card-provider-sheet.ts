import { XTREAM_CLIENT_USER_AGENT } from '@iptvnator/shared/interfaces';
import type { TmdbCardSheetSource } from '../database/operations/tmdb-card-sheet-source.operations';
import { requestWithValidatedRedirects } from '../util/validated-axios';
import { sheetUrl } from './french-audio-listening.service';

/** As long as the French-sound listening waits for a sheet. */
const SHEET_TIMEOUT_MS = 15_000;

/**
 * What a window is told of a film's provider sheet: its `info`, or why there
 * is none, in words that hold nothing of the account (an HTTP status, a
 * network code) — never its address, its user nor its password.
 */
export type TmdbCardProviderSheet =
    { readonly info: Record<string, unknown> } | { readonly failed: string };

export type ProviderSheetRead = (
    url: string,
    userAgent: string
) => Promise<unknown>;

/**
 * C204 c: the provider's `get_vod_info` sheet of the film a source names (an
 * account and its number there, read by the worker), asked once, as the
 * French-sound listening asks it: the account's user agent, 15 s at most,
 * redirects checked. Only the sheet's `info` object goes back; an answer
 * without one (« { info: [] } »: no sheet yet), an HTTP error or no answer
 * says why. No source — the title is no longer shown —: null, nothing asked.
 */
export async function readTmdbCardProviderSheet(
    source: unknown,
    read: ProviderSheetRead = readSheetOverHttp
): Promise<TmdbCardProviderSheet | null> {
    if (!isSource(source)) return null;
    let answer: unknown;
    try {
        answer = await read(
            sheetUrl(source, { type: 'movie', xtreamId: source.xtreamId }),
            (typeof source.userAgent === 'string' && source.userAgent) ||
                XTREAM_CLIENT_USER_AGENT
        );
    } catch (error) {
        return { failed: failureOf(error) };
    }
    const info = isRecord(answer) ? answer['info'] : undefined;
    return isRecord(info) ? { info } : { failed: 'no info' };
}

async function readSheetOverHttp(
    url: string,
    userAgent: string
): Promise<unknown> {
    const response = await requestWithValidatedRedirects<unknown>(
        url,
        {
            method: 'GET',
            headers: { 'User-Agent': userAgent, Accept: 'application/json' },
            timeout: SHEET_TIMEOUT_MS,
            validateStatus: (status) => status < 500,
        },
        { allowPrivateNetworks: true }
    );
    if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
    return response.data;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSource(value: unknown): value is TmdbCardSheetSource {
    return (
        isRecord(value) &&
        typeof value['serverUrl'] === 'string' &&
        typeof value['username'] === 'string' &&
        typeof value['password'] === 'string' &&
        typeof value['xtreamId'] === 'number' &&
        Number.isFinite(value['xtreamId'])
    );
}

/**
 * Why a sheet was not read, never in the error's own words: an HTTP or
 * network error may carry the address it was asked at, account and all.
 */
function failureOf(error: unknown): string {
    const failure = (isRecord(error) ? error : {}) as {
        response?: { status?: unknown };
        code?: unknown;
        message?: unknown;
    };
    const status = failure.response?.status;
    if (typeof status === 'number') return `HTTP ${status}`;
    if (
        typeof failure.message === 'string' &&
        /^HTTP \d{3}$/.test(failure.message)
    )
        return failure.message;
    return typeof failure.code === 'string' &&
        /^[A-Z][A-Z_]*$/.test(failure.code)
        ? failure.code
        : 'unreachable';
}
