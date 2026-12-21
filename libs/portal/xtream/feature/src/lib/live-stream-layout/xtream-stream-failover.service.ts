import { Injectable, Injector, inject } from '@angular/core';
import {
    XtreamApiService,
    XtreamServerMirrorsService,
    type XtreamCredentials,
} from '@iptvnator/portal/xtream/data-access';
import { normalizeXtreamServerUrl } from '@iptvnator/shared/interfaces';

/** Whether `streamUrl` was built on `server`: same origin, under its path. */
export function streamBuiltOn(streamUrl: string, server: string): boolean {
    try {
        const stream = new URL(streamUrl);
        const base = new URL(server);
        const path = base.pathname.replace(/\/+$/u, '');
        return (
            stream.origin === base.origin &&
            (stream.pathname === path || stream.pathname.startsWith(`${path}/`))
        );
    } catch {
        return false;
    }
}

/**
 * C96-2 B, the playback step (Hugo, 20 Nov 2026 at 14:07: « C96-1 A , 2 B »;
 * his idea of 17 Nov at 12:27: « plusieurs adresses miroirs pour un compte.
 * Il tombe là, essaye la suivante »). A stream of an account with backup
 * addresses stopped on the network: the account is asked again, the
 * principal first, then its backups (`XTREAM_REQUEST`), and the registry
 * keeps the address that answered. When that is no longer the address the
 * stream was built on, the caller plays it again — its stream URLs are built
 * on the active address (`XtreamUrlService`).
 */
@Injectable({ providedIn: 'root' })
export class XtreamStreamFailoverService {
    // Taken on the first failed stream, not when Direct opens (the
    // `xtream-guide-schedules.ts` pattern): opening Direct builds neither the
    // API nor the registry, and its own specs need neither.
    private readonly injector = inject(Injector);
    private get api(): XtreamApiService {
        return this.injector.get(XtreamApiService);
    }
    private get mirrors(): XtreamServerMirrorsService {
        return this.injector.get(XtreamServerMirrorsService);
    }
    /** One account check at a time per account: two failures share it. */
    private readonly checks = new Map<string, Promise<unknown>>();

    /**
     * True when the stream should start again: another of the account's
     * addresses serves it now. False without backups, when the address of the
     * stream still answers, when none answers, or for a stream that is not on
     * one of the account's addresses.
     */
    async moveOn(
        account: XtreamCredentials,
        failedStreamUrl: string
    ): Promise<boolean> {
        const backups = this.mirrors.backupsFor(account);
        if (backups.length === 0) return false;
        if (!streamBuiltOn(failedStreamUrl, this.mirrors.activeServer(account)))
            // Built before the account moved to another of its addresses.
            return [principalOf(account.serverUrl), ...backups].some(
                (address) =>
                    !!address && streamBuiltOn(failedStreamUrl, address)
            );
        await this.check(account);
        return !streamBuiltOn(
            failedStreamUrl,
            this.mirrors.activeServer(account)
        );
    }

    private check(account: XtreamCredentials): Promise<unknown> {
        const key = `${account.serverUrl}\n${account.username}`;
        let check = this.checks.get(key);
        if (!check) {
            // A background check, silent like the account facts: with every
            // address down, the two account forms outside the app's
            // background actions (no action, get_profile) opened « Xtream
            // request failed » over the stopped stream (#31, 21 Nov 2026).
            check = this.api
                .getAccountInfo(account, { suppressErrorLog: true })
                .catch(() => undefined)
                .finally(() => this.checks.delete(key));
            this.checks.set(key, check);
        }
        return check;
    }
}

function principalOf(serverUrl: string): string | null {
    try {
        return normalizeXtreamServerUrl(serverUrl);
    } catch {
        return null;
    }
}
