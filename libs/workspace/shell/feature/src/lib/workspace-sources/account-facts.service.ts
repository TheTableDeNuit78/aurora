import { Injectable, inject, signal } from '@angular/core';
import {
    sourceHealthFingerprint,
    SourceHealthHistoryService,
    SourceHealthService,
} from '@iptvnator/portal/shared/data-access';
import {
    XtreamApiService,
    xtreamConnectionState,
    XtreamServerMirrorsService,
} from '@iptvnator/portal/xtream/data-access';
import {
    accountHealth,
    isStalkerAccountPlaylist,
    isXtreamAccountPlaylist,
    PlaylistMeta,
    resolveXtreamPortalStatus,
    SourceHealthResult,
    sourceHealthError,
    sourceHealthKey,
} from '@iptvnator/shared/interfaces';
import { AccountFacts, CHECKING_FACTS } from './account-poster';

/** One fresh read per account at most every 30 s, as `PortalStatusService`. */
export const ACCOUNT_FACTS_TTL_MS = 30_000;

interface Entry {
    /** The account's address and credentials: an edit re-reads it. */
    readonly identity: string;
    readonly facts: AccountFacts;
    readonly at: number;
}

/**
 * What a provider's health answer says, for the Comptes poster (T19). A
 * provider that answered with a status this app does not know is still
 * reachable; only a failed request is « unreachable ». Credentials refused
 * (HTTP 401/403, `sourceHealthError`'s `inactive`) read as disabled.
 */
export function accountFactsFromHealth(
    result: SourceHealthResult,
    answered: boolean,
    extra: Pick<
        AccountFacts,
        'connections' | 'latencyMs' | 'servedByBackup'
    > = {
        connections: null,
        latencyMs: null,
    }
): AccountFacts {
    const known = result.state !== 'unavailable' && result.state !== 'unknown';
    if (!answered && !known) {
        return { ...CHECKING_FACTS, reach: 'unreachable' };
    }
    if (result.state === 'checking') return CHECKING_FACTS;
    return {
        reach: 'ok',
        expiresAtSeconds: result.expiresAtSeconds ?? null,
        reportedExpired: result.state === 'expired',
        disabled: result.state === 'inactive',
        ...extra,
    };
}

/** `"1798200000"` → 1798200000; empty, zero or not a number → undefined. */
function expirySeconds(value: unknown): number | undefined {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Reads each Xtream or Stalker account for the Comptes page: its end date,
 * its state, its connections and how long its server took to answer. An
 * Xtream account costs one `player_api.php` request (the one IPTVnator's own
 * account dialog makes), timed for the « Serveur » box; a Stalker account goes
 * through `SourceHealthService` (no connections, no time). M3U playlists are
 * not accounts and are never read.
 */
@Injectable({ providedIn: 'root' })
export class AccountFactsService {
    private readonly api = inject(XtreamApiService);
    private readonly mirrors = inject(XtreamServerMirrorsService);
    private readonly health = inject(SourceHealthService);
    private readonly history = inject(SourceHealthHistoryService);

    private readonly entries = signal<ReadonlyMap<string, Entry>>(new Map());
    private readonly inFlight = new Map<string, Promise<void>>();

    /**
     * The facts of an account, {@link CHECKING_FACTS} until it answers — with
     * the day it ends when this PC read it before, for this same address and
     * these credentials: Comptes shows it at once, even after a restart.
     */
    factsOf(playlist: PlaylistMeta): AccountFacts {
        const entry = this.entries().get(playlist._id);
        if (entry && entry.identity === sourceHealthKey(playlist)) {
            return entry.facts;
        }
        const kept = this.history.entries().get(playlist._id);
        return kept?.expiresAtSeconds &&
            kept.connection === sourceHealthFingerprint(playlist)
            ? { ...CHECKING_FACTS, expiresAtSeconds: kept.expiresAtSeconds }
            : CHECKING_FACTS;
    }

    /** When the account was last read (`Date.now()`); null before. */
    readAt(playlist: PlaylistMeta): number | null {
        const entry = this.entries().get(playlist._id);
        return entry && entry.identity === sourceHealthKey(playlist)
            ? entry.at
            : null;
    }

    /**
     * Reads the accounts not read in the last {@link ACCOUNT_FACTS_TTL_MS}
     * (all of them with `fresh`); a read in flight is never doubled.
     */
    async read(
        playlists: readonly PlaylistMeta[],
        { fresh = false, nowMs = Date.now() } = {}
    ): Promise<void> {
        const reads: Promise<void>[] = [];
        for (const playlist of playlists) {
            if (
                !isXtreamAccountPlaylist(playlist) &&
                !isStalkerAccountPlaylist(playlist)
            ) {
                continue;
            }
            const identity = sourceHealthKey(playlist);
            const flightKey = `${playlist._id}\n${identity}`;
            const running = this.inFlight.get(flightKey);
            if (running) {
                reads.push(running);
                continue;
            }
            const entry = this.entries().get(playlist._id);
            if (
                !fresh &&
                entry?.identity === identity &&
                nowMs - entry.at < ACCOUNT_FACTS_TTL_MS
            ) {
                continue;
            }
            const read = this.readOne(playlist, identity, nowMs).finally(() =>
                this.inFlight.delete(flightKey)
            );
            this.inFlight.set(flightKey, read);
            reads.push(read);
        }
        await Promise.all(reads);
    }

    private async readOne(
        playlist: PlaylistMeta,
        identity: string,
        startedAt: number
    ): Promise<void> {
        const facts = isXtreamAccountPlaylist(playlist)
            ? await this.readXtream(playlist)
            : accountFactsFromHealth(await this.health.check(playlist), false);
        this.entries.update((map) => {
            const next = new Map(map);
            next.set(playlist._id, { identity, facts, at: startedAt });
            return next;
        });
    }

    private async readXtream(
        playlist: PlaylistMeta & {
            serverUrl: string;
            username: string;
            password: string;
        }
    ): Promise<AccountFacts> {
        const started = performance.now();
        try {
            // Silent: the card says « the server does not answer » itself.
            // getAccountInfo's 2nd and 3rd tries carry no silent action, and
            // their toast replaced the « playlist updated » one after a save.
            const info = await this.api.getAccountInfo(
                {
                    serverUrl: playlist.serverUrl,
                    username: playlist.username,
                    password: playlist.password,
                    userAgent: playlist.userAgent?.trim() || undefined,
                },
                { suppressErrorLog: true }
            );
            const latencyMs = Math.max(
                0,
                Math.round(performance.now() - started)
            );
            const userInfo = info?.user_info;
            const connections = xtreamConnectionState(userInfo);
            const health = accountHealth(
                userInfo?.status,
                expirySeconds(userInfo?.exp_date)
            );
            // The portal's gate (« Account inactive ») puts the provider's
            // word before the date: a « Disabled » account whose date has
            // passed reads disabled here too, as when the account is opened.
            const disabled = resolveXtreamPortalStatus(info) === 'inactive';
            // C96-2 B: the account info asks the principal first, so a backup
            // still active after it means the principal did not answer.
            const servedByBackup = this.mirrors.isOnBackup(playlist);
            return accountFactsFromHealth(
                disabled ? { ...health, state: 'inactive' } : health,
                true,
                {
                    connections: connections
                        ? { active: connections.active, max: connections.max }
                        : null,
                    latencyMs,
                    ...(servedByBackup && { servedByBackup }),
                }
            );
        } catch (error) {
            return accountFactsFromHealth(sourceHealthError(error), false);
        }
    }
}
