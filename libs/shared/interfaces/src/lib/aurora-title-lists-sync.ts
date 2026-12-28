import {
    auroraTitleListsHoldMore,
    auroraTitleListsText,
    mergeAuroraTitleLists,
    parseAuroraTitleLists,
    type AuroraTitleList,
} from './aurora-title-lists';

/**
 * Idea 122 (Hugo, 22 Dec 2026): his lists of films and series, the same on
 * the PC and on its phone, through the PC's server — as « Retirer de ton
 * accueil » is (`aurora-home-hidden-sync`). The server holds one text, merged
 * from each device's; a device sends its lists when they say more than the
 * server's, and takes the server's when those say more than its own.
 *
 * The accounts are named by the server's ids: the phone's are those already,
 * the PC's mirror turns its own into them.
 */
export const AURORA_TITLE_LISTS_PATH = '/v1/aurora/title-lists';

/** `POST /v1/aurora/title-lists`: a device's lists, whole. */
export interface AuroraTitleListsRequest {
    since: number;
    lists: string;
}

/** What `GET /v1/aurora/title-lists?since=` and the POST answer. */
export interface AuroraTitleListsState {
    revision: number;
    /** The merged text; null: nothing the device does not have. */
    lists: string | null;
}

/** What a device and the server agreed on at the last pass. */
export interface AuroraTitleListsMemory {
    revision: number;
    text: string;
}

export interface AuroraTitleListsPassDeps {
    read(since: number): Promise<AuroraTitleListsState>;
    apply(request: AuroraTitleListsRequest): Promise<AuroraTitleListsState>;
    readLocal(): Promise<readonly AuroraTitleList[]>;
    /** Merges the server's into the device's, as it is by then. */
    writeLocal(theirs: readonly AuroraTitleList[]): Promise<void>;
    memory: AuroraTitleListsMemory | null;
}

/** The answer of the server, or null when it is not one. */
export function parseAuroraTitleListsState(
    body: unknown
): AuroraTitleListsState | null {
    if (typeof body !== 'object' || body === null) return null;
    const { revision, lists } = body as Record<string, unknown>;
    return Number.isSafeInteger(revision) &&
        (revision as number) >= 0 &&
        (lists === null || typeof lists === 'string')
        ? { revision: revision as number, lists: lists as string | null }
        : null;
}

const NO_LISTS = auroraTitleListsText([]);

/** One pass of a device with the server; `written`: its lists moved. */
export async function auroraTitleListsPass(
    deps: AuroraTitleListsPassDeps
): Promise<{
    memory: AuroraTitleListsMemory;
    sent: boolean;
    written: boolean;
}> {
    const { memory } = deps;
    const since = memory?.revision ?? 0;
    let state = await deps.read(since);
    const mine = await deps.readLocal();
    const text = auroraTitleListsText(mine);
    // With the server's text in hand, only what it lacks is sent; without it
    // (nothing new there), what moved here since both agreed.
    const sent =
        state.lists === null
            ? text !== (memory?.text ?? NO_LISTS)
            : auroraTitleListsHoldMore(
                  mine,
                  parseAuroraTitleLists(state.lists)
              );
    if (sent) state = await deps.apply({ since, lists: text });
    const theirs = parseAuroraTitleLists(state.lists);
    const written = auroraTitleListsHoldMore(theirs, mine);
    if (written) await deps.writeLocal(theirs);
    return {
        memory: {
            revision: state.revision,
            text: written
                ? auroraTitleListsText(mergeAuroraTitleLists(mine, theirs))
                : text,
        },
        sent,
        written,
    };
}
