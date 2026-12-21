import {
    XTREAM_CLIENT_USER_AGENT,
    normalizeXtreamServerUrl,
} from '@iptvnator/shared/interfaces';
import type {
    SeriesBackdropFillAccount,
    SeriesBackdropFillResult,
} from '../database/operations/xtream-series-backdrop-fill';

/**
 * C158 a (Hugo, 27 Nov 2026 at 16:16: « C158A »): once per account, the series
 * imported before their list's backdrops were kept get them — the provider's
 * series list asked once more, in the background, and written by the database
 * worker where a row has none. An account is done for good once written (its
 * mark lives in the database: a restart asks nothing again); one that fails
 * is asked again at the next start. One account at a time, one pass per
 * launch. Never the connectivity guard of the catalog requests: a list failing
 * in the background must not stop Hugo's browsing.
 */
export interface SeriesBackdropFillDeps {
    readonly accounts: () => Promise<SeriesBackdropFillAccount[]>;
    /** The provider's answer as it came: the worker reads it, not this thread. */
    readonly readList: (url: string, userAgent: string) => Promise<Uint8Array>;
    readonly fill: (
        playlistId: string,
        list: Uint8Array
    ) => Promise<SeriesBackdropFillResult>;
    readonly log: (message: string, error?: unknown) => void;
}

export function seriesListUrl(
    account: Pick<
        SeriesBackdropFillAccount,
        'serverUrl' | 'username' | 'password'
    >
): string {
    const url = new URL(
        `${normalizeXtreamServerUrl(account.serverUrl)}/player_api.php`
    );
    url.searchParams.append('username', account.username.trim());
    url.searchParams.append('password', account.password.trim());
    url.searchParams.append('action', 'get_series');
    return url.toString();
}

export class SeriesBackdropFill {
    private pass: Promise<void> | null = null;
    private stopped = false;

    constructor(private readonly deps: SeriesBackdropFillDeps) {}

    stop(): void {
        this.stopped = true;
    }

    /** One pass per launch: asked again, the same one. */
    run(): Promise<void> {
        if (this.stopped) return Promise.resolve();
        this.pass ??= this.fillAll();
        return this.pass;
    }

    private async fillAll(): Promise<void> {
        let accounts: SeriesBackdropFillAccount[];
        try {
            accounts = await this.deps.accounts();
        } catch (error) {
            this.deps.log('[Series backdrops] Accounts not read:', error);
            return;
        }
        for (const account of accounts) {
            if (this.stopped) return;
            try {
                const list = await this.deps.readList(
                    seriesListUrl(account),
                    account.userAgent || XTREAM_CLIENT_USER_AGENT
                );
                // Closing: no list lands on a closed database.
                if (this.stopped) return;
                await this.deps.fill(account.playlistId, list);
            } catch (error) {
                this.deps.log(
                    `[Series backdrops] Not filled for ${account.playlistId}; asked again at the next start:`,
                    error
                );
            }
        }
    }
}
