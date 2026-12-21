import { createHash } from 'node:crypto';
import {
    HOSTED_MIRROR_HEADER,
    type Playlist,
    type SourceDefinition,
} from '@iptvnator/shared/interfaces';
import {
    SOURCE_CONNECTION_FIELDS,
    sourceFromPlaylist,
} from '@iptvnator/shared/interfaces/source-definition';

/**
 * T3 step 2 (Hugo, 30 Nov 2026 — C233 a, the mirror B; C245 b at 20:04): the
 * PC's own server holds the PC's accounts, so a phone that scanned the QR has
 * them at once, and the PC never changes library.
 *
 * Both sides may change an account; a fingerprint of the last version both
 * agreed on (`digest`, kept by the PC) tells which side moved:
 * - added or changed on the PC → sent to the server;
 * - added or changed on the phone → brought back to the PC (C245 b);
 * - changed on both → the PC wins;
 * - removed on the PC → removed from the server;
 * - removed on the phone → nothing removed on the PC: the account goes back
 *   to the server (C245 b, « rien ne se perd par un doigt qui glisse »).
 *
 * The digest is a SHA-256 of the account's fields: no password is kept in
 * clear outside the PC's own database. The server's revisions restart with
 * it (`playlist-revisions.ts`), so only the digest survives between starts.
 */
export interface MirrorLink {
    /** The server's id for this PC account (the PC's own id, unless the server already had it). */
    remoteId: string;
    /** SHA-256 of the account as both sides last agreed. */
    digest: string;
}

/** PC account id → its link. */
export type MirrorLinks = Record<string, MirrorLink>;

export interface MirrorDeps {
    apiUrl: string;
    code: string;
    playlists(): Promise<Playlist[]>;
    links(): MirrorLinks;
    keepLinks(links: MirrorLinks): void;
    /**
     * Writes accounts added or changed on the phone into the PC's library
     * (each source carries the PC id it must take) and resolves with the ids
     * actually written; an id left out is tried again on the next pass.
     */
    applyToPc(sources: SourceDefinition[]): Promise<string[]>;
    fetch?: typeof fetch;
}

export interface MirrorResult {
    /** Sent to the server: new on the PC, or back after the phone removed it. */
    created: string[];
    /** The PC's change sent to the server. */
    updated: string[];
    /** Removed from the server after the PC removed it. */
    removed: string[];
    /** Brought to the PC from the phone (PC ids). */
    toPc: string[];
}

interface RemoteEntry {
    source: SourceDefinition;
    revision: string;
}

/** Marks the mirror's own requests, so the server does not call it back. */
export const MIRROR_HEADER = HOSTED_MIRROR_HEADER;

const TRIMMED = new Set<string>([
    'title',
    'url',
    'serverUrl',
    'portalUrl',
    'username',
    'password',
    'macAddress',
    'userAgent',
    'referrer',
    'origin',
]);

/**
 * What both sides keep of an account, without its id (the server may know it
 * under another one) nor a pasted M3U's text (the server's list leaves it
 * out). Strings are compared as the SQLite codec stores them: trimmed, an
 * empty one absent.
 */
export function accountDigest(source: SourceDefinition): string {
    const fields = ['title', 'kind', ...SOURCE_CONNECTION_FIELDS].map((key) => {
        const value = (source as unknown as Record<string, unknown>)[key];
        const kept =
            TRIMMED.has(key) && typeof value === 'string'
                ? value.trim() || undefined
                : (value ?? undefined);
        return [key, kept === undefined ? null : kept];
    });
    return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

export async function mirrorAccounts(deps: MirrorDeps): Promise<MirrorResult> {
    const request = deps.fetch ?? fetch;
    const call = async (
        path: string,
        init: RequestInit & { headers?: Record<string, string> } = {}
    ) =>
        request(`${deps.apiUrl}/v1/sources${path}`, {
            ...init,
            headers: {
                Authorization: `Bearer ${deps.code}`,
                [MIRROR_HEADER]: '1',
                ...(init.headers ?? {}),
            },
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
        });
    const expect = (response: Response, what: string) => {
        if (!response.ok)
            throw new Error(`Hosted server ${what}: ${response.status}`);
        return response;
    };
    const json = { 'Content-Type': 'application/json' };
    const path = (id: string) => `/${encodeURIComponent(id)}`;

    const list = expect(await call(''), 'sources');
    const remote = new Map<string, RemoteEntry>(
        ((await list.json()) as { entries: RemoteEntry[] }).entries.map(
            (entry) => [entry.source.id, entry]
        )
    );
    const before = deps.links();
    const links: MirrorLinks = {};
    const result: MirrorResult = {
        created: [],
        updated: [],
        removed: [],
        toPc: [],
    };
    const claimed = new Set<string>();
    const incoming: { pcId: string; remoteId: string; digest: string }[] = [];
    const local = await deps.playlists();
    const localIds = new Set(local.map((playlist) => playlist._id));

    for (const playlist of local) {
        const pcId = playlist._id;
        const mine = sourceFromPlaylist(playlist);
        const mineDigest = accountDigest(mine);
        const agreed = before[pcId];
        let remoteId = agreed?.remoteId ?? pcId;
        let theirs = remote.get(remoteId);
        if (!theirs && remoteId !== pcId) {
            // The server's copy went (the phone removed it): ours comes back.
            remoteId = pcId;
            theirs = remote.get(pcId);
        }
        if (!theirs) {
            const created = expect(
                await call(path(pcId), {
                    method: 'PUT',
                    headers: { ...json, 'If-None-Match': '*' },
                    body: JSON.stringify(mine),
                }),
                'create'
            );
            if (created.status === 201) {
                links[pcId] = { remoteId: pcId, digest: mineDigest };
                claimed.add(pcId);
                result.created.push(pcId);
                continue;
            }
            // 200: the server already had this account under another id.
            const canonical = (await created.json()) as SourceDefinition;
            // Two PC accounts for the same subscription: the server keeps
            // one, the first one sent stays its pair.
            if (claimed.has(canonical.id)) continue;
            remoteId = canonical.id;
            theirs = {
                source: canonical,
                revision: created.headers.get('etag') ?? '',
            };
        }
        claimed.add(remoteId);
        const theirDigest = accountDigest(theirs.source);
        if (theirDigest === mineDigest) {
            links[pcId] = { remoteId, digest: mineDigest };
            continue;
        }
        if (agreed && agreed.digest === mineDigest) {
            // Only the phone changed it: the PC takes the phone's version.
            links[pcId] = agreed.remoteId === remoteId
                ? agreed
                : { remoteId, digest: agreed.digest };
            incoming.push({ pcId, remoteId, digest: theirDigest });
            continue;
        }
        // The PC changed it (or both did, or they never agreed): the PC wins.
        expect(
            await call(path(remoteId), {
                method: 'PATCH',
                headers: { ...json, 'If-Match': theirs.revision },
                body: JSON.stringify({ ...mine, id: remoteId }),
            }),
            'update'
        );
        links[pcId] = { remoteId, digest: mineDigest };
        result.updated.push(pcId);
    }

    const removedOnPc = new Set(
        Object.entries(before)
            .filter(([pcId]) => !localIds.has(pcId))
            .map(([, link]) => link.remoteId)
    );
    for (const [remoteId, theirs] of remote) {
        if (claimed.has(remoteId)) continue;
        if (removedOnPc.has(remoteId)) {
            expect(
                await call(path(remoteId), {
                    method: 'DELETE',
                    headers: { 'If-Match': theirs.revision },
                }),
                'remove'
            );
            result.removed.push(remoteId);
            continue;
        }
        if (localIds.has(remoteId)) continue;
        // Added on the phone: the PC takes it, under the same id.
        incoming.push({
            pcId: remoteId,
            remoteId,
            digest: accountDigest(theirs.source),
        });
    }

    if (incoming.length > 0) {
        const sources: SourceDefinition[] = [];
        for (const entry of incoming) {
            // The list leaves a pasted M3U's text out; the entry has it all.
            const full = (await expect(
                await call(path(entry.remoteId)),
                'read'
            ).json()) as SourceDefinition;
            sources.push({ ...full, id: entry.pcId });
        }
        const written = new Set(await deps.applyToPc(sources));
        for (const entry of incoming) {
            if (!written.has(entry.pcId)) continue;
            links[entry.pcId] = {
                remoteId: entry.remoteId,
                digest: entry.digest,
            };
            result.toPc.push(entry.pcId);
        }
    }
    deps.keepLinks(links);
    return result;
}
