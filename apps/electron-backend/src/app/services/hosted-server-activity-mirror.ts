import { randomUUID } from 'node:crypto';
import { HOSTED_MIRROR_HEADER } from '@iptvnator/shared/interfaces';
import {
    type AccountAgreed,
    type ActivityMirrorDeps,
    type ActivityMirrorResult,
    type ActivityMirrorState,
    type MirrorRun,
    type ServerEntry,
} from './hosted-mirror-shared';
import { mirrorFavorites } from './hosted-mirror-favorites';
import { mirrorHistory } from './hosted-mirror-history';
import { mirrorPositions } from './hosted-mirror-positions';

export * from './hosted-mirror-shared';

/**
 * T3 step 3 (Hugo, 30 Nov 2026 — C233 a; 18:24: « si j'ai commencé un truc
 * sur mobile je peux reprendre là où j'étais »): the PC's favourites, history
 * and resume points on its own server, and back — so the phone that scanned
 * the QR shows the same ones, and what it watches comes back to the PC.
 *
 * The PC keeps, per account and per kind, what both sides last agreed on:
 * the server's revision and the PC's value. A side whose value moved since
 * then wins; when both moved, the later one does (a favourite: kept — nothing
 * is lost by a slipping finger). A write the PC took from the server is noted
 * as agreed at once, so it never goes back (no loop).
 */

export async function mirrorActivity(
    deps: ActivityMirrorDeps
): Promise<ActivityMirrorResult> {
    const request = deps.fetch ?? fetch;
    const call = async <T>(path: string, body?: unknown): Promise<T> => {
        const response = await request(`${deps.apiUrl}/v1${path}`, {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
                Authorization: `Bearer ${deps.code}`,
                'x-iptvnator-instance-id': deps.instanceId,
                [HOSTED_MIRROR_HEADER]: '1',
                ...(body === undefined
                    ? {}
                    : { 'Content-Type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
        });
        if (!response.ok)
            throw new Error(`Hosted server ${path}: ${response.status}`);
        return (await response.json()) as T;
    };
    const listAll = async <S>(path: string) => {
        const entries: ServerEntry<S>[] = [];
        const seen = new Set<string>();
        let cursor: string | undefined;
        do {
            const page = await call<{
                entries: ServerEntry<S>[];
                cursor?: string;
            }>(
                `${path}/items${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`
            );
            entries.push(...page.entries);
            cursor = page.cursor;
            if (cursor && seen.has(cursor))
                throw new Error('Hosted server repeated a cursor');
            if (cursor) seen.add(cursor);
        } while (cursor);
        return entries;
    };
    const operation = () => ({
        operationId: randomUUID(),
        deviceId: deps.deviceId,
    });

    const result: ActivityMirrorResult = {
        toPc: { favorites: 0, history: 0, positions: 0 },
        toServer: { favorites: 0, history: 0, positions: 0 },
        errors: [],
    };
    const accounts = await deps.accounts();
    const state: ActivityMirrorState = {};
    const before = deps.state();
    for (const { pcId } of accounts) state[pcId] = { ...before[pcId] };
    // Written only when it changed: a quiet pass touches no file.
    let kept = JSON.stringify(before);
    const keep = () => {
        const next = JSON.stringify(state);
        if (next === kept) return;
        kept = next;
        deps.keepState(JSON.parse(next) as ActivityMirrorState);
    };

    for (const { pcId, remoteId } of accounts) {
        try {
            await mirrorAccount(pcId, remoteId);
        } catch (error) {
            // This account is tried again on the next pass; the others go on.
            result.errors.push(
                `${pcId}: ${(error as Error)?.message ?? String(error)}`
            );
        }
    }
    keep();
    return result;

    async function mirrorAccount(pcId: string, remoteId: string) {
        const agreed: AccountAgreed = state[pcId];
        const run: MirrorRun = {
            call,
            listAll,
            operation,
            result,
            db: deps.db,
            instanceId: deps.instanceId,
            pcId,
            remoteId,
            source: encodeURIComponent(remoteId),
            agreed,
        };
        // Kept after each kind: a later failure keeps what went through.
        await mirrorFavorites(run);
        keep();
        await mirrorHistory(run);
        keep();
        await mirrorPositions(run);
        keep();
    }
}
