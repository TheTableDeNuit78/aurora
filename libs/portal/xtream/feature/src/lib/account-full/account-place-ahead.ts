import type { readAccountUserInfo } from './account-user-info';

/**
 * How long an account read ahead of the click may let a title start. Short:
 * someone else can take the place meanwhile, and only the click knows when.
 */
export const ACCOUNT_AHEAD_FRESH_MS = 10_000;

type AccountRead = Awaited<ReturnType<typeof readAccountUserInfo>>;

interface AccountAhead {
    readonly account: string;
    readonly held: string;
    readonly at: number;
    readonly answer: Promise<AccountRead>;
    /** The answer once it is there; `null` while it is on its way. */
    known: AccountRead;
}

/**
 * 5-LECTEUR-F5 (window 4, 22 Dec 2026; Hugo, 20 Dec at 14:08: « tres bien
 * reduire tout le temps en ms de chaque truc de l'app »): the account read
 * while its fiche is looked at, so that the click on « Lire » no longer waits
 * for the provider's answer before it asks for the film.
 *
 * One read at a time, the newest. It counts for its own account only, for
 * {@link ACCOUNT_AHEAD_FRESH_MS}, and while this app holds what it held when
 * it asked (`held`): a film stopped or a download started since changes what
 * the provider's count means, so the click asks again. It lets one start go
 * ({@link forget}).
 */
export class AccountPlaceAhead {
    private last: AccountAhead | null = null;

    /** Reads the account, unless a read that still counts is there or on its way. */
    ask(account: string, held: string, read: () => Promise<AccountRead>): void {
        if (this.counting(account, held)) return;
        const mine: AccountAhead = {
            account,
            held,
            at: Date.now(),
            answer: read(),
            known: null,
        };
        this.last = mine;
        void mine.answer.then((userInfo) => {
            mine.known = userInfo;
            // Nothing could be read: the click asks for itself.
            if (!userInfo && this.last === mine) this.last = null;
        });
    }

    /** The answer already there, or `null`. */
    known(account: string, held: string): AccountRead {
        return this.counting(account, held)?.known ?? null;
    }

    /** The read still on its way, or `null`: a click joins it, never doubles it. */
    onItsWay(account: string, held: string): Promise<AccountRead> | null {
        const last = this.counting(account, held);
        return last && !last.known ? last.answer : null;
    }

    /** A start went ahead: the count read before it is over. */
    forget(): void {
        this.last = null;
    }

    private counting(account: string, held: string): AccountAhead | null {
        const { last } = this;
        if (!last || last.account !== account || last.held !== held) {
            return null;
        }
        const age = Date.now() - last.at;
        // A clock set back must not keep an old answer alive.
        return age >= 0 && age < ACCOUNT_AHEAD_FRESH_MS ? last : null;
    }
}
