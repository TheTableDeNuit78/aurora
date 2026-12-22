import express, { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { playlists } from '@iptvnator/shared/database/schema';
import {
    AURORA_MUTED_KINDS,
    type AuroraMutedByKind,
    type AuroraMutedEntry,
    type AuroraMutedState,
} from '@iptvnator/shared/interfaces/aurora-sync';
import type { ServerStorage } from './server-storage';
import { serverUserState } from './server-user-state.table';
import { StorageRequestError } from './storage-route-errors';

/**
 * C246 a: each account's titles, beside its user state but under a namespace
 * the user-state routes never serve (`allWithTags` keeps only theirs) —
 * deleted with its account (`deleteForPlaylist`, `deleteAll`).
 */
export const AURORA_MUTED_NAMESPACE = 'aurora-muted-titles';
/** The server's revision of every account's titles, and the pruned one. */
export const AURORA_MUTED_REVISION_KEY = 'aurora:muted-revision';
export const AURORA_MUTED_PRUNED_KEY = 'aurora:muted-pruned';
/**
 * A title that answered again is remembered this long, so a device away
 * meanwhile takes it out too; one away longer gets the whole state.
 */
export const AURORA_MUTED_LEFT_KEPT_MS = 30 * 24 * 60 * 60_000;
/** Per account and screen: the oldest left titles go first, then muted. */
export const AURORA_MUTED_MAX_ENTRIES = 20_000;
const MAX_CHANGES = 60_000;
const BODY_LIMIT = '4mb';

type Entries = Record<string, AuroraMutedEntry>;
type AccountTitles = AuroraMutedByKind<Entries>;

const isTitleId = (id: string) =>
    /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id));

export function createAuroraMutedRouter(
    storage: ServerStorage,
    now: () => number = Date.now
): Router {
    const router = Router();
    const json = express.json({ limit: BODY_LIMIT });
    const db = storage.database.db;

    const counter = (key: string) => {
        const value = Number(storage.playlists.getAppState(key) ?? 0);
        return Number.isSafeInteger(value) && value > 0 ? value : 0;
    };

    const readAccount = (sourceId: string): AccountTitles => {
        const row = db
            .select({ value: serverUserState.value })
            .from(serverUserState)
            .where(
                and(
                    eq(serverUserState.namespace, AURORA_MUTED_NAMESPACE),
                    eq(serverUserState.playlistId, sourceId)
                )
            )
            .get();
        if (!row) return {};
        try {
            const parsed = JSON.parse(row.value) as AccountTitles;
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            return {};
        }
    };

    const writeAccount = (sourceId: string, titles: AccountTitles) => {
        const value = JSON.stringify(titles);
        const updatedAt = new Date().toISOString();
        db.insert(serverUserState)
            .values({
                namespace: AURORA_MUTED_NAMESPACE,
                playlistId: sourceId,
                value,
                updatedAt,
            })
            .onConflictDoUpdate({
                target: [serverUserState.namespace, serverUserState.playlistId],
                set: { value, updatedAt },
            })
            .run();
    };

    const known = () =>
        db
            .select({ id: playlists.id })
            .from(playlists)
            .all()
            .map((row) => row.id);

    /** What changed after `since` — everything when it is too old. */
    const stateSince = (since: number): AuroraMutedState => {
        const revision = counter(AURORA_MUTED_REVISION_KEY);
        const full =
            since < counter(AURORA_MUTED_PRUNED_KEY) || since > revision;
        const accounts = known();
        const sources: AuroraMutedState['sources'] = Object.create(null);
        if (full || since < revision)
            for (const sourceId of accounts) {
                const titles = readAccount(sourceId);
                const changed: AccountTitles = {};
                for (const kind of AURORA_MUTED_KINDS) {
                    const entries = titles[kind];
                    if (!entries) continue;
                    const kept: Entries = Object.create(null);
                    for (const [id, entry] of Object.entries(entries))
                        if (full || entry[2] > since) kept[id] = entry;
                    if (Object.keys(kept).length) changed[kind] = kept;
                }
                if (Object.keys(changed).length) sources[sourceId] = changed;
            }
        return { revision, full, known: accounts, sources };
    };

    // A device's revision means something on this server only.
    router.use('/aurora/muted', (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.get('x-iptvnator-instance-id') !== storage.database.instanceId)
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before syncing titles.'
            );
        next();
    });

    router.get('/aurora/muted', (req, res) => {
        res.json(stateSince(requireSince(req.query['since'] ?? '0')));
    });

    router.post('/aurora/muted', json, (req, res) => {
        const body = req.body as
            { since?: unknown; sources?: unknown } | undefined;
        const since = requireSince(body?.since);
        const changes = requireChanges(body?.sources);
        const at = now();
        storage.database.transaction(() => {
            let revision = counter(AURORA_MUTED_REVISION_KEY);
            let pruned = counter(AURORA_MUTED_PRUNED_KEY);
            for (const [sourceId, kinds] of Object.entries(changes)) {
                // An account deleted meanwhile takes nothing back.
                if (!storage.playlists.exists(sourceId)) continue;
                const titles = readAccount(sourceId);
                let touched = false;
                for (const kind of AURORA_MUTED_KINDS) {
                    const kindChanges = kinds[kind];
                    if (!kindChanges) continue;
                    const entries: Entries = (titles[kind] ??= {});
                    for (const [id, muted] of Object.entries(kindChanges)) {
                        const flag = muted ? 1 : 0;
                        // Already so: nothing moves (no revision spent).
                        if (entries[id]?.[0] === flag) continue;
                        entries[id] = [flag, at, ++revision];
                        touched = true;
                    }
                    pruned = Math.max(pruned, pruneEntries(entries, at));
                }
                if (touched) writeAccount(sourceId, titles);
            }
            storage.playlists.setAppState(
                AURORA_MUTED_REVISION_KEY,
                String(revision)
            );
            storage.playlists.setAppState(
                AURORA_MUTED_PRUNED_KEY,
                String(pruned)
            );
        });
        res.json(stateSince(since));
    });

    return router;
}

/**
 * Drops the left titles older than their keeping time, then the oldest
 * entries past the cap; answers the highest revision dropped (0: none).
 */
export function pruneEntries(entries: Entries, at: number): number {
    let pruned = 0;
    for (const [id, entry] of Object.entries(entries))
        if (entry[0] === 0 && at - entry[1] > AURORA_MUTED_LEFT_KEPT_MS) {
            pruned = Math.max(pruned, entry[2]);
            delete entries[id];
        }
    const ids = Object.keys(entries);
    if (ids.length > AURORA_MUTED_MAX_ENTRIES) {
        const oldest = ids.sort(
            (a, b) =>
                entries[a][0] - entries[b][0] ||
                entries[a][1] - entries[b][1] ||
                entries[a][2] - entries[b][2]
        );
        for (const id of oldest.slice(
            0,
            ids.length - AURORA_MUTED_MAX_ENTRIES
        )) {
            pruned = Math.max(pruned, entries[id][2]);
            delete entries[id];
        }
    }
    return pruned;
}

function requireSince(value: unknown): number {
    const since = typeof value === 'string' ? Number(value) : value;
    if (typeof since !== 'number' || !Number.isSafeInteger(since) || since < 0)
        throw new StorageRequestError(
            400,
            'invalid_since',
            'Expected a revision.'
        );
    return since;
}

function requireChanges(
    value: unknown
): Record<string, AuroraMutedByKind<Record<string, boolean>>> {
    const invalid = () =>
        new StorageRequestError(
            400,
            'invalid_body',
            'Expected { since, sources: { account: { screen: { id: muted } } } }.'
        );
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw invalid();
    let count = 0;
    const changes: Record<
        string,
        AuroraMutedByKind<Record<string, boolean>>
    > = Object.create(null);
    for (const [sourceId, kinds] of Object.entries(value)) {
        if (!sourceId || !kinds || typeof kinds !== 'object') throw invalid();
        const byKind: AuroraMutedByKind<Record<string, boolean>> = {};
        for (const [kind, ids] of Object.entries(kinds)) {
            if (
                !(AURORA_MUTED_KINDS as readonly string[]).includes(kind) ||
                !ids ||
                typeof ids !== 'object' ||
                Array.isArray(ids)
            )
                throw invalid();
            const kept: Record<string, boolean> = Object.create(null);
            for (const [id, muted] of Object.entries(ids)) {
                if (!isTitleId(id) || typeof muted !== 'boolean')
                    throw invalid();
                kept[id] = muted;
                if (++count > MAX_CHANGES) throw invalid();
            }
            byKind[kind as keyof typeof byKind] = kept;
        }
        changes[sourceId] = byKind;
    }
    return changes;
}
