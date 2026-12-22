import {
    type FavoriteKind,
    type HistoryServerItem,
    type HistoryServerState,
    KINDS,
    type MirrorRun,
    type PcRecentRow,
    sqliteStamp,
    sqliteTime,
} from './hosted-mirror-shared';

/**
 * `clearedAt`: the server's clock at the latest clear (`HistoryState` of
 * the shared interfaces); absent from a server older than it.
 */
type ClearedServerState = HistoryServerState & { clearedAt?: number };

/**
 * T3 step 3: the history of one account — the later view wins; a removal or
 * a clear on the phone wins over an older PC view, and a view again after a
 * removal on the other side keeps the title.
 */
export async function mirrorHistory(run: MirrorRun): Promise<void> {
    const {
        call,
        operation,
        result,
        db,
        instanceId,
        pcId,
        remoteId,
        source,
        agreed,
    } = run;
    const read = await call<{
        scope: { sourceIncarnation: string; provider: string };
        state: ClearedServerState;
    }>(`/history/sources/${source}`);
    let current = read.state;
    const scope = {
        instanceId: instanceId,
        sourceId: remoteId,
        sourceIncarnation: read.scope.sourceIncarnation,
        provider: 'xtream',
    };
    const agreedBefore =
        agreed.history?.incarnation === scope.sourceIncarnation;
    const known = agreedBefore ? { ...agreed.history!.items } : {};
    const serverItem = (key: string) =>
        current.items.find(
            (item) =>
                item.reference.provider === 'xtream' &&
                `${item.reference.kind}:${item.reference.id}` === key
        );
    const shown = (item: HistoryServerItem | undefined) =>
        !!item && !item.removed && item.revision > current.cleared;
    // When the phone took the title away: its removal (`viewedAt` of a
    // removed item is the server's clock at the removal) or the latest
    // clear that covers it (`clearedAt`, the server's clock at the clear),
    // the later of the two. An older server's clear has no time: null.
    const goneAt = (item: HistoryServerItem | undefined) => {
        const clearedAt = current.clearedAt;
        const lastClear =
            clearedAt !== undefined && Number.isSafeInteger(clearedAt)
                ? clearedAt
                : null;
        // C279 a (Hugo, 1 Dec 2026 18:53): a PC view not on the server yet
        // (the mirror runs once a minute) is covered by a later clear too —
        // never on an account's first pass, where an old clear would wipe
        // the PC's history from before the link.
        if (!item) return agreedBefore ? lastClear : null;
        const cleared = item.revision <= current.cleared ? lastClear : null;
        if (!item.removed) return cleared;
        return cleared === null
            ? item.viewedAt
            : Math.max(cleared, item.viewedAt);
    };
    const pc = new Map<string, PcRecentRow>();
    for (const row of await db.recents(pcId))
        if (
            KINDS.has(row.type) &&
            Number.isSafeInteger(row.xtream_id) &&
            !Number.isNaN(sqliteTime(row.viewed_at))
        )
            pc.set(`${row.type}:${row.xtream_id}`, row);
    // The PC's views go oldest first: two in the same second keep their
    // order on the phone (the server sorts a tie by its revision).
    const order = (key: string) => {
        const row = pc.get(key);
        return row ? sqliteTime(row.viewed_at) : 0;
    };
    const keys = [
        ...new Set([
            ...current.items
                .filter((item) => item.reference.provider === 'xtream')
                .map((item) => `${item.reference.kind}:${item.reference.id}`)
                .filter((key) => KINDS.has(key.split(':')[0])),
            ...pc.keys(),
            ...Object.keys(known),
        ]),
    ].sort((a, b) => order(a) - order(b));
    const send = async (
        key: string,
        kind: 'touch' | 'remove',
        viewedAt: number,
        title?: string | null
    ) => {
        const [refKind, id] = key.split(':');
        const clean = title
            ?.trim()
            .split('')
            .filter((character) => character.charCodeAt(0) >= 32)
            .join('')
            .slice(0, 512);
        const answer = await call<{
            applied: boolean;
            state: ClearedServerState;
        }>('/history/operations', {
            scope,
            operation: {
                ...operation(),
                kind,
                baseRevision: current.revision,
                viewedAt,
                reference: { provider: 'xtream', kind: refKind, id },
                ...(kind === 'touch' && clean && !clean.includes('://')
                    ? { snapshot: { title: clean } }
                    : {}),
            },
        });
        current = answer.state;
        return answer.applied;
    };
    for (const key of keys) {
        const theirs = serverItem(key);
        const visible = shown(theirs);
        const row = pc.get(key);
        const mine = row ? sqliteTime(row.viewed_at) : null;
        const was = known[key];
        const serverMoved =
            (theirs?.revision ?? 0) !== (was?.r ?? 0) ||
            visible !== (was?.v ?? false);
        const pcMoved = mine !== (was?.ms ?? null);
        if (!serverMoved && !pcMoved) continue;
        const [kind, id] = key.split(':') as [FavoriteKind, string];
        // The later view wins; a removal on one side and a view on the
        // other keeps the title (nothing is lost).
        let toPc: boolean;
        if (visible && mine !== null)
            toPc = serverMoved && (!pcMoved || theirs!.viewedAt > mine);
        else if (!visible && mine === null) toPc = true;
        // Only on the server: new there, or removed on the PC — sent
        // as a removal unless the phone viewed it again meanwhile.
        else if (visible) toPc = serverMoved;
        // Only on the PC: removed or cleared on the phone, or viewed on the
        // PC. The later wins (Hugo, 1 Dec 2026 14:43: a series removed, then
        // cleared on the phone came back): a removal or a clear at or after
        // the PC's last view removes it on the PC too, even when the PC row
        // moved since the last pass (an episode rewrites its series) or
        // nothing is agreed yet. The PC keeps whole seconds: the phone wins
        // within the same second. A PC view after it keeps the title. An
        // older server's clear has no time: a row the PC moved since the
        // last pass is kept, as before.
        else {
            const gone = goneAt(theirs);
            toPc =
                !pcMoved || (gone !== null && mine !== null && gone >= mine);
        }
        if (toPc) {
            if (visible) {
                const at = Math.floor(theirs!.viewedAt / 1000) * 1000;
                if (mine !== at) {
                    const contentId = row
                        ? row.id
                        : await db.contentId(pcId, Number(id), kind);
                    if (contentId === null) continue;
                    await db.addRecent(pcId, contentId, sqliteStamp(at));
                    result.toPc.history++;
                }
                known[key] = { r: theirs!.revision, v: true, ms: at };
            } else {
                if (row) {
                    await db.removeRecent(pcId, row.id);
                    result.toPc.history++;
                }
                if (theirs)
                    known[key] = { r: theirs.revision, v: false, ms: null };
                else delete known[key];
            }
            continue;
        }
        if (mine !== null) {
            if (!(await send(key, 'touch', mine, row?.title))) continue;
        } else if (visible) {
            if (!(await send(key, 'remove', Date.now()))) continue;
        }
        const after = serverItem(key);
        known[key] = {
            r: after?.revision ?? 0,
            v: shown(after),
            ms: mine,
        };
        result.toServer.history++;
    }
    agreed.history = {
        incarnation: scope.sourceIncarnation,
        items: known,
    };
}
