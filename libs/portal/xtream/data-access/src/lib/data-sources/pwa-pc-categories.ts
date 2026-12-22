import {
    AURORA_CATEGORY_ANSWER_WAIT_MS,
    AURORA_CATEGORY_REQUESTS_PATH,
    type AuroraCategoryAnswer,
    type AuroraCategoryType,
} from '@iptvnator/shared/interfaces/aurora-categories';
import {
    assertSourceRequestAllowed,
    sourceAuthorization,
    sourceVerificationRefusal,
} from '@iptvnator/services/source-sync/authorization';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import type { XtreamPcCategoryChange } from './xtream-data-source.interface';

/** Between two reads of an answer the PC has not given yet. */
export const PC_CATEGORY_ANSWER_POLL_MS = 400;
const CALL_TIMEOUT_MS = 15_000;

/** What a test gives instead of the page's own. */
export interface PcCategoryRequestDeps {
    readonly connection?: () => {
        readonly apiUrl: string;
        readonly instanceId: string;
    } | null;
    readonly authorization?: (url: string) => Record<string, string>;
    readonly fetch?: typeof fetch;
    readonly now?: () => number;
    readonly wait?: (ms: number) => Promise<void>;
    readonly newId?: () => string;
}

function randomId(): string {
    // crypto.randomUUID needs a secure page; the phone's page is plain http.
    const part = () => Math.random().toString(36).slice(2, 10);
    return `cat-${Date.now().toString(36)}-${part()}${part()}`;
}

/** The page's server, while this device may speak to it. */
function verifiedConnection() {
    const connection = sourceConnection();
    return connection &&
        !connection.instanceId.startsWith('pending:') &&
        sourceVerificationRefusal() === undefined
        ? connection
        : null;
}

function verifiedAuthorization(url: string): Record<string, string> {
    assertSourceRequestAllowed(url);
    return sourceAuthorization(url);
}

/**
 * 3R-TEL-CATEGORIES-GERER-F5, the phone's side (Hugo, 8 Dec 2026: « je ne
 * peux pas coche ce que je veux dans les categories comme sur le pc » ;
 * 19:17, « B »: one list, the PC's). The change goes to the server this page
 * came from; the PC takes it, writes it as its own dialog, puts its new
 * catalog, then answers. True once the PC wrote all of it; false when it is
 * away (not taken within 10 s), refused it, wrote only part, or did not
 * answer within a minute — the dialog then says it failed. Never throws.
 */
export async function sendPcCategoryChange(
    account: string,
    type: AuroraCategoryType,
    change: XtreamPcCategoryChange,
    deps: PcCategoryRequestDeps = {}
): Promise<boolean> {
    const connection = (deps.connection ?? verifiedConnection)();
    if (!connection) return false;
    const doFetch = deps.fetch ?? fetch;
    const now = deps.now ?? Date.now;
    const wait =
        deps.wait ??
        ((ms: number) =>
            new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const authorization = deps.authorization ?? verifiedAuthorization;
    const id = (deps.newId ?? randomId)();
    const base = `${connection.apiUrl}${AURORA_CATEGORY_REQUESTS_PATH}`;
    // No init: a GET.
    const call = (url: string, init: RequestInit = {}) =>
        doFetch(url, {
            ...init,
            redirect: 'error',
            signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
            headers: {
                ...authorization(url),
                'Content-Type': 'application/json',
                'X-IPTVnator-Instance-Id': connection.instanceId,
            },
        });
    try {
        const sent = await call(base, {
            method: 'POST',
            body: JSON.stringify({
                id,
                account,
                type,
                hide: [...change.hide],
                show: [...change.show],
                ...(change.shownByHand
                    ? { shownByHand: [...change.shownByHand] }
                    : {}),
            }),
        });
        if (sent.status !== 202) return false;
        const until = now() + AURORA_CATEGORY_ANSWER_WAIT_MS;
        while (now() < until) {
            await wait(PC_CATEGORY_ANSWER_POLL_MS);
            const read = await call(`${base}/${encodeURIComponent(id)}`);
            // 404: not taken within 10 s (the PC is away), or ran out.
            if (read.status !== 200) return false;
            const answer = (await read.json()) as AuroraCategoryAnswer | null;
            if (answer?.state === 'done') return answer.ok === true;
        }
        return false;
    } catch {
        return false;
    }
}
