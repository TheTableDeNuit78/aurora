import {
    type ActivityServerState,
    type MirrorRun,
    type PcPositionRow,
    positionFromServer,
    positionKey,
    positionPrint,
    sqliteTime,
} from './hosted-mirror-shared';

/**
 * T3 step 3 (Hugo, 30 Nov 2026 at 20:04: « la dernière position »): the
 * resume points of one account, films and episodes — the later write wins.
 */
export async function mirrorPositions(run: MirrorRun): Promise<void> {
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
        `/activity/sources/${source}`
    );
    const known =
        agreed.activity?.incarnation === context.sourceIncarnation
            ? { ...agreed.activity.items }
            : {};
    const server = new Map<string, ActivityServerState>();
    for (const entry of await listAll<ActivityServerState>(
        `/activity/sources/${source}`
    )) {
        const content = entry.address.content;
        if (content.provider !== 'xtream') continue;
        if (content.kind === 'vod')
            server.set(`vod:${content.id}`, entry.state);
        else if (content.kind === 'episode')
            server.set(
                `episode:${content.seriesId}:${content.id}`,
                entry.state
            );
    }
    const pc = new Map<string, PcPositionRow>();
    for (const row of await db.positions(pcId)) {
        if (
            !Number.isSafeInteger(row.contentXtreamId) ||
            (row.contentType === 'episode' &&
                !Number.isSafeInteger(row.seriesXtreamId))
        )
            continue;
        pc.set(positionKey(row), row);
    }
    // The PC's resume points go oldest first (same second: same order).
    const order = (key: string) => {
        const time = sqliteTime(pc.get(key)?.updatedAt);
        return Number.isFinite(time) ? time : 0;
    };
    const keys = [
        ...new Set([...server.keys(), ...pc.keys(), ...Object.keys(known)]),
    ].sort((a, b) => order(a) - order(b));
    for (const key of keys) {
        const theirs = server.get(key);
        const row = pc.get(key);
        const mine = positionPrint(row);
        const was = known[key];
        const serverMoved = (theirs?.revision ?? 0) !== (was?.r ?? 0);
        const pcMoved = mine !== (was?.fp ?? null);
        if (!serverMoved && !pcMoved) continue;
        const fromServer = theirs ? positionFromServer(key, theirs, row) : null;
        if (positionPrint(fromServer ?? undefined) === mine) {
            known[key] = { r: theirs?.revision ?? 0, fp: mine };
            continue;
        }
        // Both moved: the later write wins (Hugo, 20:04: « la dernière
        // position »); the server's time is its own (`updatedAt`).
        const toPc =
            serverMoved &&
            (!pcMoved ||
                !(sqliteTime(row?.updatedAt) > sqliteTime(theirs?.updatedAt)));
        if (toPc && theirs) {
            if (fromServer) await db.savePosition(pcId, fromServer);
            else if (row)
                await db.clearPosition(
                    pcId,
                    row.contentXtreamId,
                    row.contentType
                );
            known[key] = {
                r: theirs.revision,
                fp: positionPrint(fromServer ?? undefined),
            };
            result.toPc.positions++;
            continue;
        }
        const [kind, first, second] = key.split(':');
        const address = {
            instanceId: instanceId,
            scope: 'shared',
            sourceId: remoteId,
            sourceIncarnation: context.sourceIncarnation,
            content:
                kind === 'episode'
                    ? {
                          provider: 'xtream',
                          kind: 'episode',
                          seriesId: first,
                          id: second,
                      }
                    : { provider: 'xtream', kind: 'vod', id: first },
        };
        let body: Record<string, unknown>;
        // The real time of the PC's resume point, kept by the server for
        // the PC's own mirror: « Reprendre » keeps its order on the phone.
        const writtenAt = sqliteTime(row?.updatedAt);
        if (row) {
            const watched = mine === 'w';
            const duration = Math.floor(row.durationSeconds ?? 0);
            body = {
                ...operation(),
                kind: 'import',
                expectedRevision: theirs?.revision ?? 0,
                watched,
                resume: watched
                    ? null
                    : {
                          positionSeconds: Math.max(
                              0,
                              Math.floor(row.positionSeconds)
                          ),
                          ...(duration > 0
                              ? { durationSeconds: duration }
                              : {}),
                      },
                positionMetadata: {
                    contentXtreamId: row.contentXtreamId,
                    ...(row.seriesXtreamId != null
                        ? { seriesXtreamId: row.seriesXtreamId }
                        : {}),
                    ...(row.seasonNumber != null
                        ? { seasonNumber: row.seasonNumber }
                        : {}),
                    ...(row.episodeNumber != null
                        ? { episodeNumber: row.episodeNumber }
                        : {}),
                    ...(row.audioCodec ? { audioCodec: row.audioCodec } : {}),
                },
            };
        } else if (theirs) {
            body = {
                ...operation(),
                kind: 'reset',
                expectedRevision: theirs.revision,
            };
        } else {
            delete known[key];
            continue;
        }
        const applied = await call<{
            status: 'applied' | 'conflict';
            state: ActivityServerState;
        }>('/activity/operations', {
            address,
            operation: body,
            ...(row && Number.isFinite(writtenAt)
                ? { writtenAt: new Date(writtenAt).toISOString() }
                : {}),
        });
        if (applied.status !== 'applied') continue;
        known[key] = { r: applied.state.revision, fp: mine };
        result.toServer.positions++;
    }
    agreed.activity = {
        incarnation: context.sourceIncarnation,
        items: known,
    };
}
