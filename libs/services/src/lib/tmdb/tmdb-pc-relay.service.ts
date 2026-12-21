import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import type { SourceServerConnection } from '@iptvnator/shared/interfaces';
import { setTmdbRelay, type TmdbRelay } from '@iptvnator/shared/tmdb';
import {
    assertSourceRequestAllowed,
    onSourceVerified,
    sourceAuthorization,
    sourceVerificationRefusal,
} from '../source-sync/source-authorization';
import { sourceConnection } from '../source-sync/source-connection';

const STATUS_TIMEOUT_MS = 8000;
/** Back in front: the PC's TMDB asked again, at most this often. */
const RECHECK_MS = 30_000;

/**
 * 3R-TEL-ACTEUR-TMDB-F5 (Hugo, 8 Dec 2026 at 02:50 and 02:59: « au
 * téléphone, la fiche acteur passe par le TMDB du PC, la clé reste au PC »).
 * The phone follows its PC's TMDB (`<api>/tmdb/status`): while the PC
 * lends it, `TmdbApiClient` asks the PC's server for a device without a
 * key of its own. Never on the PC itself (`window.electron`), nor without a
 * server, nor while the server refuses this device — the same rule as the
 * phone's sound relay (`hostedAudioRelayBridge`). Asked once the server is
 * verified, again when the app comes back in front, and at a 503.
 */
@Injectable({ providedIn: 'root' })
export class TmdbPcRelayService {
    private readonly destroyRef = inject(DestroyRef);
    private readonly lent = signal(false);
    private started = false;
    private checking = false;
    private checkedAt = 0;

    /** True while this phone's PC lends it TMDB; always false on the PC. */
    readonly available = this.lent.asReadonly();

    start(): void {
        if (this.started || !phoneServer()) return;
        this.started = true;
        const stopVerified = onSourceVerified(() => void this.check(true));
        const inFront = () => {
            if (document.visibilityState === 'visible') void this.check(false);
        };
        document.addEventListener('visibilitychange', inFront);
        this.destroyRef.onDestroy(() => {
            this.started = false;
            stopVerified();
            document.removeEventListener('visibilitychange', inFront);
            setTmdbRelay(null);
        });
        void this.check(true);
    }

    private async check(force: boolean): Promise<void> {
        const server = phoneServer();
        if (!server) return this.apply(null);
        if (this.checking) return;
        if (!force && Date.now() - this.checkedAt < RECHECK_MS) return;
        const url = `${server.apiUrl}/tmdb/status`;
        try {
            // Not verified yet: `onSourceVerified` asks again.
            assertSourceRequestAllowed(url);
        } catch {
            return;
        }
        this.checking = true;
        try {
            const response = await fetch(url, {
                redirect: 'error',
                headers: sourceAuthorization(url),
                ...(typeof AbortSignal.timeout === 'function'
                    ? { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) }
                    : {}),
            });
            const body = response.ok
                ? ((await response.json()) as { available?: unknown } | null)
                : null;
            this.checkedAt = Date.now();
            this.apply(body?.available === true ? server : null);
        } catch {
            // Offline for now: what was known stays, asked again later.
        } finally {
            this.checking = false;
        }
    }

    private apply(server: SourceServerConnection | null): void {
        // Stopped meanwhile (the app closed): nothing installed again.
        if (!this.started) return;
        setTmdbRelay(server ? this.relay(server) : null);
        this.lent.set(server !== null);
    }

    private relay(server: SourceServerConnection): TmdbRelay {
        return {
            baseUrl: `${server.apiUrl}/tmdb/3`,
            headers: (url) => {
                assertSourceRequestAllowed(url);
                return sourceAuthorization(url);
            },
            unavailable: () => void this.check(true),
        };
    }
}

function phoneServer(): SourceServerConnection | null {
    if (
        typeof window === 'undefined' ||
        (window as { electron?: unknown }).electron
    )
        return null;
    const connection = sourceConnection();
    if (
        !connection ||
        connection.instanceId.startsWith('pending:') ||
        sourceVerificationRefusal() !== undefined
    )
        return null;
    return connection;
}
