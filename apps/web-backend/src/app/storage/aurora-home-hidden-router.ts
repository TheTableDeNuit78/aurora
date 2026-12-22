import express, { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { playlists } from '@iptvnator/shared/database/schema';
import {
    AURORA_HOME_HIDDEN_CAP,
    auroraHomeHiddenSecondOf,
    isAuroraHomeHiddenSecond,
    isAuroraHomeHiddenTitle,
    type AuroraHomeHiddenEntry,
    type AuroraHomeHiddenMarks,
    type AuroraHomeHiddenState,
} from '@iptvnator/shared/interfaces/aurora-sync';
import type { ServerStorage } from './server-storage';
import { serverUserState } from './server-user-state.table';
import { StorageRequestError } from './storage-route-errors';

/**
 * C277 b1 (Hugo, 1 Dec 2026 18:31): « Retirer de ton accueil » of the PC
 * and of its phone, one entry per account and title — the newest second
 * hidden — beside the account's user state, under a namespace the
 * user-state routes never serve (`allWithTags` keeps only theirs), deleted
 * with its account (`deleteForPlaylist`, `deleteAll`), as the ⚠ titles.
 */
export const AURORA_HOME_HIDDEN_NAMESPACE = 'aurora-home-hidden';
/** The server's revision of every account's marks, and the pruned one. */
export const AURORA_HOME_HIDDEN_REVISION_KEY = 'aurora:home-hidden-revision';
export const AURORA_HOME_HIDDEN_PRUNED_KEY = 'aurora:home-hidden-pruned';
/** Per account, as many as a device keeps: the oldest views leave first. */
export const AURORA_HOME_HIDDEN_MAX_ENTRIES = AURORA_HOME_HIDDEN_CAP;
const MAX_CHANGES = 20_000;
const BODY_LIMIT = '2mb';

type Entries = Record<string, AuroraHomeHiddenEntry>;

export function createAuroraHomeHiddenRouter(storage: ServerStorage): Router {
    const router = Router();
    const json = express.json({ limit: BODY_LIMIT });
    const db = storage.database.db;

    const counter = (key: string) => {
        const value = Number(storage.playlists.getAppState(key) ?? 0);
        return Number.isSafeInteger(value) && value > 0 ? value : 0;
    };

    const readAccount = (sourceId: string): Entries => {
        const row = db
            .select({ value: serverUserState.value })
            .from(serverUserState)
            .where(
                and(
                    eq(serverUserState.namespace, AURORA_HOME_HIDDEN_NAMESPACE),
                    eq(serverUserState.playlistId, sourceId)
                )
            )
            .get();
        const entries: Entries = Object.create(null);
        if (!row) return entries;
        let parsed: unknown;
        try {
            parsed = JSON.parse(row.value);
        } catch {
            return entries;
        }
        if (!parsed || typeof parsed !== 'object') return entries;
        // Only well-formed entries: a damaged value never breaks a pass.
        for (const [title, entry] of Object.entries(parsed))
            if (
                isAuroraHomeHiddenTitle(title) &&
                Array.isArray(entry) &&
                isAuroraHomeHiddenSecond(entry[0]) &&
                Number.isSafeInteger(entry[1])
            )
                entries[title] = [entry[0], entry[1]];
        return entries;
    };

    const writeAccount = (sourceId: string, entries: Entries) => {
        const value = JSON.stringify(entries);
        const updatedAt = new Date().toISOString();
        db.insert(serverUserState)
            .values({
                namespace: AURORA_HOME_HIDDEN_NAMESPACE,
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
    const stateSince = (since: number): AuroraHomeHiddenState => {
        const revision = counter(AURORA_HOME_HIDDEN_REVISION_KEY);
        const full =
            since < counter(AURORA_HOME_HIDDEN_PRUNED_KEY) || since > revision;
        const accounts = known();
        const sources: AuroraHomeHiddenState['sources'] = Object.create(null);
        if (full || since < revision)
            for (const sourceId of accounts) {
                const entries = readAccount(sourceId);
                const changed: Entries = Object.create(null);
                for (const title of Object.keys(entries))
                    if (full || entries[title][1] > since)
                        changed[title] = entries[title];
                if (Object.keys(changed).length) sources[sourceId] = changed;
            }
        return { revision, full, known: accounts, sources };
    };

    // A device's revision means something on this server only.
    router.use('/aurora/home-hidden', (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.get('x-iptvnator-instance-id') !== storage.database.instanceId)
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before syncing marks.'
            );
        next();
    });

    router.get('/aurora/home-hidden', (req, res) => {
        res.json(stateSince(requireSince(req.query['since'] ?? '0')));
    });

    router.post('/aurora/home-hidden', json, (req, res) => {
        const body = req.body as
            { since?: unknown; sources?: unknown } | undefined;
        const since = requireSince(body?.since);
        const changes = requireMarks(body?.sources);
        storage.database.transaction(() => {
            let revision = counter(AURORA_HOME_HIDDEN_REVISION_KEY);
            let pruned = counter(AURORA_HOME_HIDDEN_PRUNED_KEY);
            for (const sourceId of Object.keys(changes)) {
                // An account deleted meanwhile takes nothing back.
                if (!storage.playlists.exists(sourceId)) continue;
                const entries = readAccount(sourceId);
                const titles = changes[sourceId];
                let touched = false;
                for (const title of Object.keys(titles)) {
                    // The newer view wins; as new or older: nothing moves.
                    if ((entries[title]?.[0] ?? 0) >= titles[title]) continue;
                    entries[title] = [titles[title], ++revision];
                    touched = true;
                }
                if (!touched) continue;
                pruned = Math.max(pruned, pruneHomeHidden(entries));
                writeAccount(sourceId, entries);
            }
            storage.playlists.setAppState(
                AURORA_HOME_HIDDEN_REVISION_KEY,
                String(revision)
            );
            storage.playlists.setAppState(
                AURORA_HOME_HIDDEN_PRUNED_KEY,
                String(pruned)
            );
        });
        res.json(stateSince(since));
    });

    return router;
}

/**
 * Past the cap, drops the oldest views (then the oldest revisions) — by the
 * second each hides, whatever its version (C346 a: an « Annuler » hides
 * none, and leaves first) —; answers the highest revision dropped (0: none).
 */
export function pruneHomeHidden(
    entries: Entries,
    max = AURORA_HOME_HIDDEN_MAX_ENTRIES
): number {
    const titles = Object.keys(entries);
    if (titles.length <= max) return 0;
    let pruned = 0;
    const second = (title: string) =>
        auroraHomeHiddenSecondOf(entries[title][0]);
    const oldest = titles.sort(
        (a, b) => second(a) - second(b) || entries[a][1] - entries[b][1]
    );
    for (const title of oldest.slice(0, titles.length - max)) {
        pruned = Math.max(pruned, entries[title][1]);
        delete entries[title];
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

function requireMarks(value: unknown): AuroraHomeHiddenMarks {
    const invalid = () =>
        new StorageRequestError(
            400,
            'invalid_body',
            'Expected { since, sources: { account: { "kind:id": second } } }.'
        );
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw invalid();
    let count = 0;
    const marks: AuroraHomeHiddenMarks = Object.create(null);
    for (const [sourceId, titles] of Object.entries(value)) {
        if (
            !sourceId ||
            !titles ||
            typeof titles !== 'object' ||
            Array.isArray(titles)
        )
            throw invalid();
        const kept: Record<string, number> = Object.create(null);
        for (const [title, second] of Object.entries(titles)) {
            if (
                !isAuroraHomeHiddenTitle(title) ||
                !isAuroraHomeHiddenSecond(second)
            )
                throw invalid();
            kept[title] = second;
            if (++count > MAX_CHANGES) throw invalid();
        }
        marks[sourceId] = kept;
    }
    return marks;
}
