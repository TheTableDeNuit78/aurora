import {
    AURORA_TITLE_LISTS_EVENT,
    AURORA_TITLE_LISTS_STORAGE_KEY,
    HOSTED_MIRROR_HEADER,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_TITLE_LISTS_PATH,
    auroraTitleListsPass,
    auroraTitleListsText,
    mergeAuroraTitleLists,
    parseAuroraTitleLists,
    parseAuroraTitleListsState,
    type AuroraTitleList,
    type AuroraTitleListsMemory,
    type AuroraTitleListsRequest,
} from '@iptvnator/shared/interfaces/aurora-sync';
import {
    createHomeHiddenLane,
    HOME_HIDDEN_WRITE_TRIES,
    pageListWriteScript,
    type HomeHiddenLane,
    type HostedHomeHiddenDeps,
} from './hosted-mirror-home-hidden';

/**
 * Idea 122 (Hugo, 22 Dec 2026): his lists of films and series, the PC's with
 * its own server — where the phone takes them and gives its own. They live in
 * the PC page's `localStorage`, under the PC's account ids: a pass reads them
 * there, and writes the server's merged into them only if they are still what
 * it read, else merges again on what the page holds by then.
 *
 * Nothing is kept between two launches: the first pass reads the server's
 * lists whole, and a merge done twice changes nothing. An account the server
 * does not hold yet keeps its titles here, and one the PC does not hold leaves
 * its own there; the pass after it is shared starts over, so they move then.
 */
export interface HostedTitleListsDeps extends Pick<
    HostedHomeHiddenDeps,
    'accounts' | 'page' | 'session'
> {
    fetch?: typeof fetch;
}

/** The lists with their accounts renamed; a title of no known one is left. */
function withAccounts(
    lists: readonly AuroraTitleList[],
    names: ReadonlyMap<string, string>
): AuroraTitleList[] {
    return lists.map((list) => ({
        ...list,
        titles: list.titles.flatMap((title) => {
            const account = names.get(title.account);
            return account ? [{ ...title, account }] : [];
        }),
    }));
}

/** The PC's lists with its own server: a pass at a time, asked at will. */
export function hostedTitleLists(deps: HostedTitleListsDeps): HomeHiddenLane {
    let agreed: { with: string; memory: AuroraTitleListsMemory } | null = null;
    const pass = async (): Promise<void> => {
        const session = deps.session();
        const page = deps.page();
        if (!session?.instanceId || !page) return;
        const { apiUrl, code, instanceId } = session;
        const accounts = await deps.accounts();
        if (!accounts.length) return;
        const toServer = new Map(
            accounts.map(({ pcId, remoteId }) => [pcId, remoteId])
        );
        const toPc = new Map(
            accounts.map(({ pcId, remoteId }) => [remoteId, pcId])
        );
        // Another server, or an account shared since: from the start again.
        const pair = JSON.stringify([instanceId, [...toServer].sort()]);
        const call = async (query: string, body?: AuroraTitleListsRequest) => {
            const response = await (deps.fetch ?? fetch)(
                `${apiUrl}${AURORA_TITLE_LISTS_PATH}${query}`,
                {
                    method: body ? 'POST' : 'GET',
                    headers: {
                        Authorization: `Bearer ${code}`,
                        'x-iptvnator-instance-id': instanceId,
                        // The PC's own write: the server does not call it back.
                        [HOSTED_MIRROR_HEADER]: '1',
                        ...(body ? { 'Content-Type': 'application/json' } : {}),
                    },
                    ...(body ? { body: JSON.stringify(body) } : {}),
                    redirect: 'error',
                    signal: AbortSignal.timeout(15000),
                }
            );
            if (!response.ok) throw new Error(`${response.status}`);
            const state = parseAuroraTitleListsState(await response.json());
            if (!state) throw new Error('unreadable answer');
            // Without the titles of an account the PC does not hold: each pass
            // would find them missing here, and send everything again.
            const known = new Map([...toPc.keys()].map((id) => [id, id]));
            return state.lists === null
                ? state
                : {
                      ...state,
                      lists: auroraTitleListsText(
                          withAccounts(
                              parseAuroraTitleLists(state.lists),
                              known
                          )
                      ),
                  };
        };
        // The text as the pass read it: the write starts from it.
        let read: string | null = null;
        const { memory } = await auroraTitleListsPass({
            read: (since) => call(`?since=${since}`),
            apply: (body) => call('', body),
            readLocal: async () => {
                read = asText(
                    await page.executeJavaScript(
                        `localStorage.getItem(${JSON.stringify(AURORA_TITLE_LISTS_STORAGE_KEY)})`
                    )
                );
                return withAccounts(parseAuroraTitleLists(read), toServer);
            },
            writeLocal: async (theirs) => {
                const forPc = withAccounts(theirs, toPc);
                for (let tries = 0; tries < HOME_HIDDEN_WRITE_TRIES; tries++) {
                    const answer = (await page.executeJavaScript(
                        pageListWriteScript(
                            AURORA_TITLE_LISTS_STORAGE_KEY,
                            AURORA_TITLE_LISTS_EVENT,
                            read,
                            auroraTitleListsText(
                                mergeAuroraTitleLists(
                                    parseAuroraTitleLists(read),
                                    forPc
                                )
                            )
                        )
                    )) as { written?: boolean; raw?: unknown } | null;
                    if (answer?.written === true) return;
                    // He made a gesture meanwhile: merge again on it.
                    read = asText(answer?.raw);
                }
                throw new Error('the page kept writing');
            },
            memory: agreed?.with === pair ? agreed.memory : null,
        });
        agreed = { with: pair, memory };
    };
    return createHomeHiddenLane(pass, (error) =>
        console.warn(
            `[hosted-mirror] title lists: ${(error as Error)?.message ?? String(error)}`
        )
    );
}

const asText = (value: unknown): string | null =>
    typeof value === 'string' ? value : null;
