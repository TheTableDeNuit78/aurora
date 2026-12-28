import { inject, Injectable } from '@angular/core';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import type { OpenedWhenFree, OpenWhenFree } from '@iptvnator/services';
import {
    xtreamAccountOfStream,
    type AccountStream,
    type StreamAccount,
} from '@iptvnator/shared/interfaces';
import { PlayingAnywhereService } from '@iptvnator/ui/playback';
import { AccountOthersService, counted } from './account-others.service';
import { readAccountUserInfo } from './account-user-info';

/**
 * DEFAUT-VERIFIER-VERSIONS-PREND-LA-PLACE-F1 (28 Dec 2026): « Check » asks a
 * version's server without opening the film, but a server that refuses the
 * question had it opened for a moment. On an account of one place, that could
 * cut whatever played there, and « Available » asked four at once.
 *
 * So a version is opened only on an account where nothing plays, one at a
 * time: nothing of his there — read, downloaded, or let go too recently for
 * the provider to have given its place back, the version opened just before
 * included — and nobody counted by the provider (one `player_api` read, no
 * place taken). On a doubt it is not opened: a version left unchecked costs a
 * click, the other way would cut his parents.
 */
@Injectable({ providedIn: 'root' })
export class FreePlaceService {
    private readonly api = inject(XtreamApiService);
    private readonly others = inject(AccountOthersService);
    private readonly anywhere = inject(PlayingAnywhereService);
    /** By account, the last opening asked there: the next one waits for it. */
    private readonly turns = new Map<string, Promise<unknown>>();

    /** For `StreamProbeService.probe`: opens this stream if its place is free. */
    whenFree(stream: AccountStream): OpenWhenFree {
        const account = xtreamAccountOfStream(stream);
        // A film served outside its account takes no place there.
        if (!account) return async (open) => ({ answer: await open() });
        return <T>(open: () => Promise<T>) =>
            this.inTurn(account, async (): Promise<OpenedWhenFree<T>> => {
                const place = await this.place(account);
                return place === 'free'
                    ? { answer: await open() }
                    : { refused: place };
            });
    }

    private async place(
        account: StreamAccount
    ): Promise<'free' | 'taken' | 'unsaid'> {
        // On the phone, what its PC reads there; the PC asks nothing.
        await this.anywhere.refreshElsewhereStops();
        if (this.others.his(account).length) return 'taken';
        const userInfo = await readAccountUserInfo(this.api, account);
        // Started while the provider answered.
        if (this.others.his(account).length) return 'taken';
        if (!userInfo) return 'unsaid';
        // A panel that never says its places: only his own are known.
        return counted(userInfo) ? 'taken' : 'free';
    }

    private inTurn<T>(
        { username, password }: StreamAccount,
        run: () => Promise<T>
    ): Promise<T> {
        const key = JSON.stringify([username, password]);
        const before = this.turns.get(key) ?? Promise.resolve();
        const mine = before.then(run, run);
        this.turns.set(key, mine);
        const done = () => {
            if (this.turns.get(key) === mine) this.turns.delete(key);
        };
        mine.then(done, done);
        return mine;
    }
}
