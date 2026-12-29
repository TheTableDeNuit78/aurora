import { resetAccount, resetAll } from './data-store.js';
import { resetSilentLive } from './silent-live.js';
import { resetStreamsAsked } from './streams-asked.js';

/**
 * `POST /reset`: one account's fixture state — its caches, the streams asked
 * of it — or every account's, without one.
 */
export function resetFixtures(account?: {
    readonly username: string;
    readonly password: string;
}): void {
    if (account) resetAccount(account.username, account.password);
    else resetAll();
    resetStreamsAsked(account?.username, account?.password);
    resetSilentLive();
}
