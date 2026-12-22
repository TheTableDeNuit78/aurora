import {
    type FavoriteKind,
    type FavoriteServerState,
    KINDS,
    type MirrorRun,
    type PcFavoriteRow,
} from './hosted-mirror-shared';

/**
 * T3 step 3: the favourites of one account — the side that moved since the
 * last agreement wins; both moved apart: the favourite stays.
 */
export async function mirrorFavorites(run: MirrorRun): Promise<void> {
    const {
        call,
        listAll,
        operation,
        result,
        db,
        instanceId,
        pcId,
        remoteId,
        source,
        agreed,
    } = run;
    const context = await call<{ sourceIncarnation: string }>(
        `/favorites/sources/${source}`
    );
    const known =
        agreed.favorites?.incarnation === context.sourceIncarnation
            ? { ...agreed.favorites.items }
            : {};
    const server = new Map<string, FavoriteServerState>();
    for (const entry of await listAll<FavoriteServerState>(
        `/favorites/sources/${source}`
    )) {
        const content = entry.address.content;
        if (content.provider === 'xtream' && KINDS.has(content.kind))
            server.set(`${content.kind}:${content.id}`, entry.state);
    }
    const pc = new Map<string, PcFavoriteRow>();
    for (const row of await db.favorites(pcId))
        if (KINDS.has(row.type) && Number.isSafeInteger(row.xtream_id))
            pc.set(`${row.type}:${row.xtream_id}`, row);
    const keys = new Set([
        ...server.keys(),
        ...pc.keys(),
        ...Object.keys(known),
    ]);
    for (const key of keys) {
        const [kind, id] = key.split(':') as [FavoriteKind, string];
        const theirs = server.get(key) ?? { revision: 0, member: false };
        const row = pc.get(key);
        const mine = !!row;
        const was = known[key];
        const serverMoved = theirs.revision !== (was?.r ?? 0);
        const pcMoved = mine !== (was?.m ?? false);
        if (!serverMoved && !pcMoved) continue;
        if (theirs.member === mine) {
            known[key] = { r: theirs.revision, m: mine };
            continue;
        }
        // Both moved apart: the favourite stays (nothing is lost).
        const toPc = serverMoved && (!pcMoved || theirs.member);
        if (toPc) {
            if (theirs.member) {
                const contentId = await db.contentId(pcId, Number(id), kind);
                // Not in the PC's catalog yet: tried again later.
                if (contentId === null) continue;
                if (!(await db.addFavorite(pcId, contentId))) continue;
            } else if (row) {
                await db.removeFavorite(pcId, row.favorite_id);
            }
            known[key] = { r: theirs.revision, m: theirs.member };
            result.toPc.favorites++;
            continue;
        }
        const snapshot: Record<string, string> = {};
        const title = row?.title?.trim();
        if (title)
            snapshot['title'] = Array.from(title)
                .filter((character) => character.charCodeAt(0) >= 32)
                .join('')
                .slice(0, 512);
        if (
            row?.tmdb_id &&
            Number.isSafeInteger(row.tmdb_id) &&
            row.tmdb_id > 0
        )
            snapshot['tmdbId'] = String(row.tmdb_id);
        if (
            row?.release_year &&
            Number.isSafeInteger(row.release_year) &&
            row.release_year > 0
        )
            snapshot['releaseYear'] = String(row.release_year);
        const applied = await call<{
            status: 'applied' | 'conflict';
            state: FavoriteServerState;
        }>('/favorites/operations', {
            address: {
                instanceId: instanceId,
                scope: 'shared',
                sourceId: remoteId,
                sourceIncarnation: context.sourceIncarnation,
                content: { provider: 'xtream', kind, id },
            },
            operation: {
                ...operation(),
                expectedRevision: theirs.revision,
                member: mine,
                ...(mine && Object.keys(snapshot).length ? { snapshot } : {}),
            },
        });
        // A conflict: the phone wrote meanwhile; the next pass sees it.
        if (applied.status !== 'applied') continue;
        known[key] = { r: applied.state.revision, m: mine };
        result.toServer.favorites++;
    }
    agreed.favorites = {
        incarnation: context.sourceIncarnation,
        items: known,
    };
}
