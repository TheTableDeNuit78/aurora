import type { Injector } from '@angular/core';
import { xtreamConnectionState } from '@iptvnator/portal/xtream/data-access';
import { StreamRefusalService, type StreamRefusal } from '@iptvnator/services';
import { resolveXtreamPortalStatus } from '@iptvnator/shared/interfaces';
import {
    AccountFullCheckService,
    type AccountFullPlaylist,
} from './account-full/account-full-check.service';
import { REFUSED_STREAM_HTTP_STATUS } from './live-stream-layout/live-channel-refusal';

/** Too slow, a range the file does not have, asked too often: no refusal. */
const NO_REFUSAL: readonly number[] = [408, 416, 429];

/** The provider answered, and refused: a 4xx, never a server's own error. */
export function isRefusal(status: number | null | undefined): boolean {
    return (
        !!status &&
        status >= 400 &&
        status < 500 &&
        !NO_REFUSAL.includes(status)
    );
}

/**
 * The mobile app, 4.29: a title refused again after its playback failed. Its
 * account is asked — one `player_api` read, 2 s at most, no place taken —, so
 * the player says the true reason rather than « Rien reçu de ton
 * fournisseur ». `null`: the account stays mute, or nothing explains it.
 * What it needs is taken at the refusal only.
 */
export async function askRefusalReason(
    injector: Injector,
    account: AccountFullPlaylist,
    title: string,
    httpStatus: number | null | undefined
): Promise<StreamRefusal | null> {
    try {
        const accounts = injector.get(AccountFullCheckService);
        const { userInfo, full } = await accounts.afterRefusal(account);
        const status = resolveXtreamPortalStatus({ user_info: userInfo });
        if (status === 'expired') return 'expired';
        if (status === 'inactive') return 'closed';
        if (status !== 'active') return null;
        // A 404 is the title's own, whoever is on the account (as in Direct).
        const dead = httpStatus === 404 || httpStatus === 410;
        if (full) return dead ? null : 'full';
        // His own last stream, still counted: no place is free, and the
        // network has no part in it. Nor in a 407: the place, or the title.
        const places = xtreamConnectionState(userInfo);
        if (places && places.max > 0 && places.active >= places.max)
            return null;
        if (httpStatus === REFUSED_STREAM_HTTP_STATUS) return null;
        const refusals = injector.get(StreamRefusalService);
        return refusals.refusedByNetwork(account.id, title) ? 'network' : null;
    } catch {
        // An account nobody can ask explains nothing.
        return null;
    }
}
