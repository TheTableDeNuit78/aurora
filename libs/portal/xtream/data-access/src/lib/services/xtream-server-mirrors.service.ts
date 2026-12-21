import { Injectable, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    normalizeXtreamServerUrl,
    xtreamServerCandidates,
} from '@iptvnator/shared/interfaces';

interface ServerKey {
    readonly serverUrl: string;
    readonly username: string;
}

function principalOf(serverUrl: string): string | null {
    try {
        return normalizeXtreamServerUrl(serverUrl);
    } catch {
        return null;
    }
}

function keyOf(principal: string, username: string): string {
    return `${principal}\n${username.trim()}`;
}

/**
 * C96-2 B: which address an Xtream account answers on right now. The main
 * process tries the backups when the principal stops answering
 * (`XTREAM_REQUEST`) and says which one served; this keeps that answer for
 * the session, so the stream URLs built afterwards (`XtreamUrlService`) go to
 * the server that answers. Nothing is written back: the principal stays the
 * account's saved address and identity, and the next start tries it first.
 */
@Injectable({ providedIn: 'root' })
export class XtreamServerMirrorsService {
    private readonly playlists = inject(Store, {
        optional: true,
    })?.selectSignal(selectAllPlaylistsMeta);
    private readonly served = signal<ReadonlyMap<string, string>>(new Map());

    /** The account's backups, normalized, the principal and doubles left out. */
    backupsFor({ serverUrl, username }: ServerKey): string[] {
        const principal = principalOf(serverUrl);
        if (!principal) return [];
        const account = (this.playlists?.() ?? []).find(
            (playlist) =>
                !!playlist.serverUrl &&
                !playlist.portalUrl &&
                (playlist.username ?? '').trim() === username.trim() &&
                principalOf(playlist.serverUrl) === principal
        );
        return xtreamServerCandidates(
            principal,
            account?.backupServerUrls
        ).slice(1);
    }

    /** The address to use now: the backup that last served, or the principal. */
    activeServer({ serverUrl, username }: ServerKey): string {
        const principal = principalOf(serverUrl);
        if (!principal) return serverUrl;
        return this.served().get(keyOf(principal, username)) ?? principal;
    }

    /** Whether a backup, not the principal, serves the account right now. */
    isOnBackup({ serverUrl, username }: ServerKey): boolean {
        const principal = principalOf(serverUrl);
        return !!principal && this.served().has(keyOf(principal, username));
    }

    /**
     * Notes who answered a request: a backup is kept as the active address,
     * the principal (no `servedBy`) clears it.
     */
    noteServedBy({ serverUrl, username }: ServerKey, servedBy?: string): void {
        const principal = principalOf(serverUrl);
        if (!principal) return;
        const key = keyOf(principal, username);
        const backup =
            servedBy && principalOf(servedBy) !== principal
                ? principalOf(servedBy)
                : null;
        if ((this.served().get(key) ?? null) === backup) return;
        this.served.update((map) => {
            const next = new Map(map);
            if (backup) next.set(key, backup);
            else next.delete(key);
            return next;
        });
    }
}
