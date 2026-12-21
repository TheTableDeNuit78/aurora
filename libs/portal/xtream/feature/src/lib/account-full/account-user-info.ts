import type { XtreamApiService } from '@iptvnator/portal/xtream/data-access';

/**
 * How long the provider may take to say how many places are taken before the
 * title starts anyway: a slow panel never holds a start back longer.
 */
export const ACCOUNT_FULL_CHECK_TIMEOUT_MS = 2000;

/** The Xtream account whose plan is asked. */
export interface AccountPlanTarget {
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    readonly userAgent?: string;
}

/**
 * The account's `user_info` (its places, the ones taken), or `null` when the
 * provider did not answer within {@link ACCOUNT_FULL_CHECK_TIMEOUT_MS}: read
 * before a start (« Compte plein ») and when the phone starts reading while
 * this PC downloads from the account (3R-T3-tel-pendant-telechargement).
 */
export async function readAccountUserInfo(
    api: Pick<XtreamApiService, 'getAccountInfo'>,
    account: AccountPlanTarget
) {
    const abort = new AbortController();
    const timer = setTimeout(
        () => abort.abort(),
        ACCOUNT_FULL_CHECK_TIMEOUT_MS
    );
    try {
        const info = await api.getAccountInfo(
            {
                serverUrl: account.serverUrl,
                username: account.username,
                password: account.password,
                userAgent: account.userAgent?.trim() || undefined,
            },
            { signal: abort.signal, suppressErrorLog: true }
        );
        return info?.user_info ?? null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}
