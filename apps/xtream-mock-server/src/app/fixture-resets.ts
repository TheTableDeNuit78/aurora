import { resetAccount, resetAll } from './data-store.js';
import { resetDroppingEpisodes } from './dropping-episode.js';
import { resetRefusedLive } from './refused-live.js';

/**
 * `POST /reset`: one account's fixture state — its caches, its dropped
 * episodes, its refused channels (C484 C's e2e, 10 Dec 2026: `revient`
 * kept a refusal 3 min, and the next test found its channel already sent)
 * — or every account's, without one.
 */
export function resetFixtures(account?: {
    readonly username: string;
    readonly password: string;
}): void {
    if (account) resetAccount(account.username, account.password);
    else resetAll();
    resetDroppingEpisodes(account?.username, account?.password);
    resetRefusedLive(account?.username, account?.password);
}
