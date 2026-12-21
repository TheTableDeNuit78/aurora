import { createHash } from 'node:crypto';
import {
    AURORA_RECENT_LIMIT,
    AURORA_RECENT_PATH,
    HOSTED_MIRROR_HEADER,
    type AuroraRecentLists,
} from '@iptvnator/shared/interfaces';
import { onCatalogChanged, onCatalogImported } from './catalog-imported-signal';
import { databaseWorkerClient } from './database-worker-client';
import type { CatalogPushSession } from './hosted-catalog-push';
import { sharedXtreamAccounts } from './hosted-mirror-accounts';

/**
 * 3R-TEL-ACCUEIL-NOUVEAUTES-F5 (Hugo, 10 Dec 2026 at 14:52: « j'ai pas
 * nouvelle série, nouveau film comme sur le PC »): the PC puts on its server
 * the newest films and series its own Home reads — the same SQL rule, with
 * « French only » ticked and not, whatever its box — each row under the
 * server's id of its account; the phone's Home reads them
 * (`AURORA_RECENT_PATH`). Read again when a catalog is imported or changed,
 * and at a pass of the accounts once `RECENT_RECHECK_MS` have gone by (a title
 * dated ahead comes in once its day comes, as on the PC); put only when they
 * changed. One pass at a time; an error is logged and tried again.
 */

/** Four reads of 48 rows at most: cheap; the PC's Home reads at each visit. */
export const RECENT_RECHECK_MS = 10 * 60 * 1000;
/**
 * Read twice the rows kept: a title of an account the server does not hold
 * is dropped, and the lists still reach 24 (`AURORA_RECENT_LIMIT`).
 */
const READ_LIMIT = AURORA_RECENT_LIMIT * 2;
const RETRY_BASE_MS = 60_000;
const RETRY_MAX_MS = 30 * 60_000;
const PUT_TIMEOUT_MS = 30_000;
const INSTANCE_HEADER = 'x-iptvnator-instance-id';

export type RecentKind = 'vod' | 'series';

export interface RecentPushDeps {
    readonly session: () => CatalogPushSession | null | undefined;
    /** The PC's accounts its server holds: PC id and the server's id. */
    readonly accounts: () => Promise<
        readonly { readonly pcId: string; readonly remoteId: string }[]
    >;
    /** The PC Home's newest of a kind, « French only » ticked or not. */
    readonly read: (
        kind: RecentKind,
        french: boolean,
        limit: number
    ) => Promise<unknown>;
    readonly log: (message: string) => void;
    readonly fetch?: typeof fetch;
    readonly now?: () => number;
    /** Delay of `schedule()`: the calls of one burst make one pass. */
    readonly waitMs?: number;
}

export interface RecentPush {
    /** A pass soon (after `waitMs`); it reads only when it is time to. */
    schedule(): void;
    /** A catalog changed: read again at the next pass. */
    changed(): void;
    /** The server stops: no more pass, nothing remembered. */
    stop(): void;
    /** One pass now; asked during a pass, it runs once after it. */
    run(): Promise<void>;
    /** Resolves when no pass runs. */
    idle(): Promise<void>;
}

interface Held {
    /** What the server holds, as far as the PC knows. */
    readonly version?: string;
    /** When the base was last read. */
    readonly checkedAt: number;
    /** `changes` when the base was read; -1: read it at the next pass. */
    readonly mark: number;
    readonly failures: number;
    readonly retryAt: number;
}

export function createRecentPush(deps: RecentPushDeps): RecentPush {
    const now = deps.now ?? Date.now;
    const waitMs = deps.waitMs ?? 2_000;
    let held: Held | undefined;
    let instance: string | undefined;
    let changes = 0;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<void> | undefined;
    let again = false;

    /** The rows of the accounts the server holds, under its ids. */
    const lists = async (
        french: boolean,
        remoteOf: ReadonlyMap<string, string>
    ): Promise<AuroraRecentLists> => {
        const keep = (rows: unknown) => {
            if (!Array.isArray(rows))
                throw new Error('the database gave no rows');
            const kept: Record<string, unknown>[] = [];
            for (const row of rows) {
                const remoteId = remoteOf.get(
                    String((row as { playlist_id?: unknown })?.playlist_id)
                );
                if (remoteId)
                    kept.push({
                        ...(row as Record<string, unknown>),
                        playlist_id: remoteId,
                    });
                if (kept.length === AURORA_RECENT_LIMIT) break;
            }
            return kept as unknown as AuroraRecentLists['movies'];
        };
        return {
            movies: keep(await deps.read('vod', french, READ_LIMIT)),
            series: keep(await deps.read('series', french, READ_LIMIT)),
        };
    };

    const pass = async (gen: number) => {
        const session = deps.session();
        const instanceId = session?.instanceId;
        if (!session || !instanceId) return;
        if (instanceId !== instance) {
            // Another server: it holds nothing the PC remembers.
            held = undefined;
            instance = instanceId;
        }
        const at = now();
        if (held && at < held.retryAt) return;
        if (held?.mark === changes && at - held.checkedAt < RECENT_RECHECK_MS)
            return;
        const mark = changes;
        try {
            const remoteOf = new Map(
                (await deps.accounts()).map((account) => [
                    account.pcId,
                    account.remoteId,
                ])
            );
            const french = await lists(true, remoteOf);
            const all = await lists(false, remoteOf);
            if (gen !== generation) return;
            const body = JSON.stringify({ french, all });
            const version = createHash('sha1').update(body).digest('hex');
            const checkedAt = now();
            if (held?.version !== version) {
                const response = await (deps.fetch ?? fetch)(
                    `${session.apiUrl}${AURORA_RECENT_PATH}`,
                    {
                        method: 'PUT',
                        headers: {
                            Authorization: `Bearer ${session.code}`,
                            [INSTANCE_HEADER]: instanceId,
                            [HOSTED_MIRROR_HEADER]: '1',
                            'Content-Type': 'application/json',
                        },
                        body: `{"version":"${version}",${body.slice(1)}`,
                        redirect: 'error',
                        signal: AbortSignal.timeout(PUT_TIMEOUT_MS),
                    }
                );
                // An answer's body is never read: its socket goes back free.
                await response.body?.cancel().catch(() => undefined);
                if (gen !== generation) return;
                if (response.status !== 204)
                    throw new Error(`the server answered ${response.status}`);
            }
            held = { version, checkedAt, mark, failures: 0, retryAt: 0 };
        } catch (error) {
            if (gen !== generation) return;
            // The next pass tries again, then 1 min later, 2, 4… up to 30.
            const failures = (held?.failures ?? 0) + 1;
            held = {
                version: held?.version,
                checkedAt: held?.checkedAt ?? 0,
                mark: -1,
                failures,
                retryAt:
                    now() +
                    (failures < 2
                        ? 0
                        : Math.min(
                              RETRY_BASE_MS * 2 ** (failures - 2),
                              RETRY_MAX_MS
                          )),
            };
            deps.log(
                `[hosted-recent] ${error instanceof Error ? error.message : String(error)}`
            );
        }
    };

    const run = (): Promise<void> => {
        if (running) {
            again = true;
            return running;
        }
        const gen = generation;
        running = (async () => {
            try {
                do {
                    again = false;
                    await pass(gen);
                } while (again && gen === generation);
            } finally {
                running = undefined;
                // Asked again after a stop: a pass of the new run (which
                // clears `again` before its first await).
                if (again) void run();
            }
        })();
        return running;
    };

    const schedule = () => {
        if (timer) return;
        timer = setTimeout(() => {
            timer = undefined;
            void run();
        }, waitMs);
        timer.unref?.();
    };

    return {
        schedule,
        changed: () => {
            changes++;
            schedule();
        },
        stop: () => {
            generation++;
            again = false;
            clearTimeout(timer);
            timer = undefined;
            held = undefined;
            instance = undefined;
        },
        run,
        idle: async () => {
            while (running) await running;
        },
    };
}

/** The push of the PC's server; started and stopped with it. */
export function hostedRecentPush(
    session: () => CatalogPushSession | null | undefined
): RecentPush {
    const push = createRecentPush({
        session,
        accounts: sharedXtreamAccounts,
        read: (kind, french, limit) =>
            databaseWorkerClient.request<unknown[]>(
                'DB_GET_GLOBAL_RECENTLY_ADDED',
                { kind, limit, frenchRule: french }
            ),
        log: (message) => console.warn(message),
    });
    // A catalog imported, a title removed or changed: grouped with the rest.
    onCatalogImported(() => push.changed());
    onCatalogChanged(() => push.changed());
    return push;
}
