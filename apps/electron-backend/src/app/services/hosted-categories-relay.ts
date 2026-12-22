import {
    HEARD_FRENCH_CHANGED_EVENT,
    HOSTED_MIRROR_HEADER,
    type AuroraCatalogType,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_CATEGORY_REQUESTS_PATH,
    parseAuroraCategoryRequest,
    type AuroraCategoryRequest,
    type AuroraCategoryType,
} from '@iptvnator/shared/interfaces/aurora-categories';
import {
    parseXtreamCategoryLanguageExceptions,
    serializeXtreamCategoryLanguageExceptions,
    xtreamCategoryLanguageExceptionsKey,
} from '@iptvnator/shared/interfaces/xtream-category-language-exceptions';
import { databaseWorkerClient } from './database-worker-client';

/**
 * 3R-TEL-CATEGORIES-GERER-F5, the PC's side (Hugo, 8 Dec 2026: « j'aimerais
 * comme avoir sur pc cache nimporte quelle cate dans direct pareil pour film
 * et serie » ; 19:17, choice B: one list, the PC's). The phone asked its
 * server to hide or show categories; the server says so (`changed`). This
 * relay takes the waiting requests and writes each one exactly as the PC's own
 * « Gérer les catégories » does (`category-management-dialog.component.ts`):
 * the categories of another language shown by hand first, then the explicit
 * choices — so the PC's other PC hears it through Firebase as a change made
 * here. Then the PC's screens read their lists again, the account's catalog
 * of that type is put again for the phone, and only then the phone hears the
 * answer: what it reads next is the new list.
 */

export interface CategoryRelaySession {
    readonly apiUrl: string;
    readonly code: string;
    readonly instanceId?: string | null;
}

/** What the relay uses of the PC's base (its worker). */
export interface CategoryRelayDb {
    /** Every category of the type, hidden ones too. */
    categories(
        pcId: string,
        type: AuroraCategoryType
    ): Promise<readonly { id: number; xtream_id: number }[]>;
    /** An explicit choice, as the dialog's (`updateCategoryVisibility(…, true)`). */
    visibility(categoryIds: number[], hidden: boolean): Promise<boolean>;
    readState(key: string): Promise<string | null>;
    writeState(key: string, value: string): Promise<boolean>;
}

export interface CategoryRelayDeps {
    session(): CategoryRelaySession | null | undefined;
    /** The accounts the server holds: the PC's id and the phone's. */
    accounts(): Promise<readonly { pcId: string; remoteId: string }[]>;
    db: CategoryRelayDb;
    /** The PC's screens read their lists again (as after the other PC's). */
    tellScreens(): void;
    /** The account's catalog of the type put again; resolves once put. */
    putCatalog(pcId: string, type: AuroraCatalogType): Promise<void>;
    log(message: string): void;
    fetch?: typeof fetch;
}

export interface CategoryRelay {
    /** The phone asked: take what waits, write it in order, answer. */
    refresh(): Promise<void>;
    /** The server stops: forget what was going on. */
    stop(): void;
}

const catalogTypeOf = (type: AuroraCategoryType): AuroraCatalogType =>
    type === 'movies' ? 'movie' : type;

/** What one request did to the PC's base. */
export interface CategoryRequestWrite {
    /** The PC's id of the account. */
    readonly pcId: string;
    /**
     * Something was asked of the base: its screens and the phone's catalog
     * read it again — even when a later step failed, as the dialog does.
     */
    readonly touched: boolean;
    /** Every step written: the phone hears « done ». */
    readonly ok: boolean;
}

const reason = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

/**
 * One request written in the PC's base, as its dialog writes it, step by
 * step, stopping at the first that fails; null when the server's account is
 * not one of the PC's. An id the base no longer has (gone from the provider)
 * is left out. A list shown by hand that cannot be read is not written over:
 * the other types' would be lost (the dialog reads it as empty).
 */
export async function writeCategoryRequest(
    deps: Pick<CategoryRelayDeps, 'accounts' | 'db' | 'log'>,
    request: AuroraCategoryRequest
): Promise<CategoryRequestWrite | null> {
    const account = (await deps.accounts()).find(
        (candidate) => candidate.remoteId === request.account
    );
    if (!account) return null;
    const { pcId } = account;
    const rows = await deps.db.categories(pcId, request.type);
    const local = new Map(rows.map((row) => [row.xtream_id, row.id]));
    const ids = (xtreamIds: readonly number[]) =>
        xtreamIds
            .map((xtreamId) => local.get(xtreamId))
            .filter((id): id is number => id !== undefined);
    const shownByHand = request.shownByHand;
    const hide = ids(request.hide);
    const show = ids(request.show);

    const steps: [string, () => Promise<boolean>][] = [];
    // First the categories shown by hand, so the screens' next read of the
    // visibility already sees them (as the dialog: C40 B).
    if (shownByHand !== undefined)
        steps.push([
            'shown by hand',
            async () => {
                const key = xtreamCategoryLanguageExceptionsKey(pcId);
                const others = parseXtreamCategoryLanguageExceptions(
                    await deps.db.readState(key)
                ).filter((row) => row.categoryType !== request.type);
                const shown = shownByHand
                    .filter((xtreamId) => local.has(xtreamId))
                    .map((xtreamId) => ({
                        categoryType: request.type,
                        xtreamId,
                    }));
                return deps.db.writeState(
                    key,
                    serializeXtreamCategoryLanguageExceptions([
                        ...others,
                        ...shown,
                    ])
                );
            },
        ]);
    if (hide.length > 0)
        steps.push(['hidden', () => deps.db.visibility(hide, true)]);
    if (show.length > 0)
        steps.push(['shown', () => deps.db.visibility(show, false)]);

    for (const [what, step] of steps) {
        let done = false;
        try {
            done = await step();
        } catch (error) {
            deps.log(`[hosted-categories] ${what}: ${reason(error)}`);
        }
        if (!done) {
            deps.log(`[hosted-categories] ${request.id}: ${what} not written`);
            return { pcId, touched: true, ok: false };
        }
    }
    return { pcId, touched: steps.length > 0, ok: true };
}

const written = (result: unknown) =>
    (result as { success?: unknown } | null | undefined)?.success === true;

/** The PC's base, on the worker channels its dialog uses. */
export const workerCategoryRelayDb: CategoryRelayDb = {
    categories: (pcId, type) =>
        databaseWorkerClient.request<{ id: number; xtream_id: number }[]>(
            'DB_GET_ALL_CATEGORIES',
            { playlistId: pcId, type }
        ),
    visibility: async (categoryIds, hidden) =>
        written(
            await databaseWorkerClient.request(
                'DB_UPDATE_CATEGORY_VISIBILITY',
                {
                    categoryIds,
                    hidden,
                    explicit: true,
                }
            )
        ),
    readState: (key) =>
        databaseWorkerClient.request<string | null>('DB_GET_APP_STATE', {
            key,
        }),
    writeState: async (key, value) =>
        written(
            await databaseWorkerClient.request('DB_SET_APP_STATE', {
                key,
                value,
            })
        ),
};

/** The PC's page, as `webContents` (only its `send`). */
export interface CategoryRelayPage {
    send(channel: string): void;
}

/**
 * The PC's own relay (`hosted-server.service.ts`): on its worker's base, its
 * screens told on the channel the other PC's changes use, its log in the
 * console.
 */
export function workerCategoryRelay(
    deps: Pick<
        CategoryRelayDeps,
        'session' | 'accounts' | 'putCatalog' | 'fetch'
    > & {
        page(): CategoryRelayPage | null;
    }
): CategoryRelay {
    return createCategoryRelay({
        session: deps.session,
        accounts: deps.accounts,
        db: workerCategoryRelayDb,
        tellScreens: () => deps.page()?.send(HEARD_FRENCH_CHANGED_EVENT),
        putCatalog: deps.putCatalog,
        log: (message) => console.warn(message),
        fetch: deps.fetch,
    });
}

export function createCategoryRelay(deps: CategoryRelayDeps): CategoryRelay {
    const doFetch = (url: string, init: RequestInit) =>
        (deps.fetch ?? fetch)(url, {
            ...init,
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
        });
    const live = () => {
        const session = deps.session();
        return session?.instanceId
            ? { ...session, instanceId: session.instanceId }
            : undefined;
    };
    const headers = (session: { code: string; instanceId: string }) => ({
        Authorization: `Bearer ${session.code}`,
        'x-iptvnator-instance-id': session.instanceId,
        [HOSTED_MIRROR_HEADER]: '1',
        'Content-Type': 'application/json',
    });
    let generation = 0;
    let running: Promise<void> | null = null;
    let again = false;

    const pass = async () => {
        const gen = generation;
        const session = live();
        if (!session) return;
        const response = await doFetch(
            `${session.apiUrl}${AURORA_CATEGORY_REQUESTS_PATH}`,
            { headers: headers(session) }
        );
        if (!response.ok)
            throw new Error(`category requests: ${response.status}`);
        const body = (await response.json()) as { requests?: unknown } | null;
        const requests = Array.isArray(body?.requests)
            ? body.requests
                  .map(parseAuroraCategoryRequest)
                  .filter(
                      (request): request is AuroraCategoryRequest => !!request
                  )
            : [];
        // In the order they were asked: a « show » after a « hide » wins.
        for (const request of requests) {
            if (gen !== generation) return;
            let write: CategoryRequestWrite | null = null;
            try {
                write = await writeCategoryRequest(deps, request);
            } catch (error) {
                deps.log(`[hosted-categories] ${request.id}: ${reason(error)}`);
            }
            // The PC's own screens read its base again even when the server
            // stopped meanwhile: the base did change.
            if (write?.touched)
                try {
                    deps.tellScreens();
                } catch (error) {
                    deps.log(`[hosted-categories] screens: ${reason(error)}`);
                }
            if (gen !== generation) return;
            if (write?.touched) {
                // The phone reads the new list once it hears « done ».
                await deps
                    .putCatalog(write.pcId, catalogTypeOf(request.type))
                    .catch((error: unknown) =>
                        deps.log(
                            `[hosted-categories] catalog: ${reason(error)}`
                        )
                    );
                if (gen !== generation) return;
            }
            const answer = await doFetch(
                `${session.apiUrl}${AURORA_CATEGORY_REQUESTS_PATH}/${encodeURIComponent(request.id)}`,
                {
                    method: 'PUT',
                    headers: headers(session),
                    body: JSON.stringify({ ok: write?.ok === true }),
                }
            );
            if (!answer.ok)
                deps.log(
                    `[hosted-categories] answer ${request.id}: ${answer.status}`
                );
        }
    };

    return {
        refresh() {
            if (running) {
                again = true;
                return running;
            }
            running = (async () => {
                try {
                    do {
                        again = false;
                        await pass().catch((error) =>
                            deps.log(`[hosted-categories] ${reason(error)}`)
                        );
                    } while (again);
                } finally {
                    running = null;
                }
            })();
            return running;
        },
        stop() {
            generation++;
            again = false;
        },
    };
}
