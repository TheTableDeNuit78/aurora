import { Injectable, inject, signal } from '@angular/core';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { DataService, resetHostConnectivityGuard } from '@iptvnator/services';
import {
    PlaylistMeta,
    isXtreamAccountPlaylist,
    resolveXtreamPortalExpiration,
    resolveXtreamPortalStatus,
} from '@iptvnator/shared/interfaces';

/**
 * What the home page says of an Xtream account that does not serve: its
 * provider does not answer, or answers that the subscription is over or the
 * account switched off — the three states of Films' strip
 * (`xtream-cached-offline-notice.component.ts`).
 */
export type DashboardProviderProblem = 'unavailable' | 'expired' | 'inactive';

/** One account's verdict, as the home page last read it. */
export interface DashboardProviderVerdict {
    /** Null: the provider answered and the account serves. */
    readonly problem: DashboardProviderProblem | null;
    /** Unix seconds; null when the provider gives no date, or no answer. */
    readonly expiresAtSeconds: number | null;
    /** When it was read (ms since the epoch). */
    readonly at: number;
    /** The connection it was read for: an edited account is read again. */
    readonly connection: string;
}

/**
 * How long a verdict holds: opening the home page again within it asks
 * nothing — the same 30 s as IPTVnator's `PortalStatusService`.
 */
export const DASHBOARD_PROVIDER_STATUS_TTL_MS = 30_000;

type ProviderAnswer = Pick<
    DashboardProviderVerdict,
    'problem' | 'expiresAtSeconds'
>;

type XtreamAccount = PlaylistMeta & {
    serverUrl: string;
    username: string;
    password: string;
};

function connectionOf(account: XtreamAccount): string {
    return JSON.stringify([
        account.serverUrl,
        account.username,
        account.password,
        account.userAgent?.trim() || '',
    ]);
}

/**
 * 4-2 (C119 3; Hugo, 24 Nov 2026: « 3 oui » — « Ton fournisseur ne répond
 * pas » and « Réessayer » on the home page, as Films, Series and Live say
 * it): the home page reads its rows from the database, so it never asked
 * the providers anything and never said one was down — the account-expiry
 * checks stayed off with the sources' row (Hugo, 17 Nov 2026 at 21:13).
 * Here each Xtream account is asked its account info once the page is
 * ready, as Films asks it (`XtreamApiService.getAccountInfo`: the principal
 * address, then its backups, C96-2 B), and the verdict is read the same way
 * (`resolveXtreamPortalStatus`). Stalker accounts are left out: their own
 * pages say nothing of the kind.
 *
 * Root-provided: a verdict outlives the page, so going back and forth
 * between the home page and Films asks again only after
 * {@link DASHBOARD_PROVIDER_STATUS_TTL_MS}; two near-simultaneous asks for
 * one account share one request.
 */
@Injectable({ providedIn: 'root' })
export class DashboardProviderStatusService {
    private readonly api = inject(XtreamApiService);
    private readonly dataService = inject(DataService);

    private readonly verdictsState = signal<
        ReadonlyMap<string, DashboardProviderVerdict>
    >(new Map());
    /** Per playlist id; an account no longer listed is dropped. */
    readonly verdicts = this.verdictsState.asReadonly();

    private readonly checkingState = signal(false);
    /** True while « Réessayer » asks again. */
    readonly checking = this.checkingState.asReadonly();

    private readonly inFlight = new Map<string, Promise<ProviderAnswer>>();

    private readonly hiddenEndsState = signal<ReadonlySet<string>>(new Set());
    /** The « subscription ends » strips put away since the app started. */
    readonly hiddenEnds = this.hiddenEndsState.asReadonly();

    /** « Masquer » on one of them: kept here, it outlives the page. */
    hideEnd(key: string): void {
        this.hiddenEndsState.update((keys) => new Set(keys).add(key));
    }

    /**
     * Reads each Xtream account of `playlists` whose verdict is missing,
     * older than the TTL, or read for another connection; `fresh` reads them
     * all again. Never throws: an account whose provider fails is
     * `unavailable`.
     */
    async check(
        playlists: readonly PlaylistMeta[],
        options: { readonly fresh?: boolean; readonly now?: number } = {}
    ): Promise<void> {
        const accounts = playlists.filter(isXtreamAccountPlaylist);
        this.prune(new Set(accounts.map((account) => account._id)));
        const now = options.now ?? Date.now();
        await Promise.all(
            accounts.map(async (account) => {
                const connection = connectionOf(account);
                const known = this.verdictsState().get(account._id);
                if (
                    !options.fresh &&
                    known &&
                    known.connection === connection &&
                    now - known.at < DASHBOARD_PROVIDER_STATUS_TTL_MS
                ) {
                    return;
                }
                const answer = await this.ask(account, connection);
                this.verdictsState.update((map) =>
                    new Map(map).set(account._id, {
                        ...answer,
                        at: Date.now(),
                        connection,
                    })
                );
            })
        );
    }

    /**
     * « Réessayer »: the accounts said not to serve are asked again for
     * real — the main process first forgets the failures it recorded for
     * their hosts, as Films' « Vérifier à nouveau » does.
     */
    async retry(playlists: readonly PlaylistMeta[]): Promise<void> {
        if (this.checkingState()) return;
        const verdicts = this.verdictsState();
        const failing = playlists
            .filter(isXtreamAccountPlaylist)
            .filter((account) => verdicts.get(account._id)?.problem);
        if (failing.length === 0) return;
        this.checkingState.set(true);
        try {
            await Promise.all(
                failing.map((account) =>
                    resetHostConnectivityGuard(
                        this.dataService,
                        account.serverUrl
                    )
                )
            );
            for (const account of failing) {
                this.inFlight.delete(connectionOf(account));
            }
            await this.check(failing, { fresh: true });
        } finally {
            this.checkingState.set(false);
        }
    }

    private ask(
        account: XtreamAccount,
        connection: string
    ): Promise<ProviderAnswer> {
        const pending = this.inFlight.get(connection);
        if (pending) return pending;
        const request = this.api
            .getAccountInfo(
                {
                    serverUrl: account.serverUrl,
                    username: account.username,
                    password: account.password,
                    userAgent: account.userAgent?.trim() || undefined,
                },
                { suppressErrorLog: true }
            )
            .then(
                (response): ProviderAnswer => {
                    const status = resolveXtreamPortalStatus(response);
                    return {
                        problem: status === 'active' ? null : status,
                        expiresAtSeconds:
                            resolveXtreamPortalExpiration(response),
                    };
                },
                (): ProviderAnswer => ({
                    problem: 'unavailable',
                    expiresAtSeconds: null,
                })
            )
            .finally(() => {
                if (this.inFlight.get(connection) === request) {
                    this.inFlight.delete(connection);
                }
            });
        this.inFlight.set(connection, request);
        return request;
    }

    private prune(listed: ReadonlySet<string>): void {
        const verdicts = this.verdictsState();
        if ([...verdicts.keys()].every((id) => listed.has(id))) return;
        this.verdictsState.set(
            new Map([...verdicts].filter(([id]) => listed.has(id)))
        );
    }
}
