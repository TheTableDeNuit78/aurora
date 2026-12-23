import {
    AURORA_PLAYING_STOPPED_MS,
    xtreamAccountOfStream,
    type AuroraElsewhereStop,
    type StreamAccount,
} from '@iptvnator/shared/interfaces';

/**
 * This app's streams that stopped a moment ago: the provider still counts
 * each for about 5 min, and a download that starts must not take them for
 * somebody else's (3R-TELECHARGEMENT-COUPE-REPREND-LA-PLACE-F1). The PC page
 * and the phone say their whole list each time (C407 D); the downloads add
 * theirs. In this process's memory only.
 */
const said: Record<'pc' | 'phone', readonly AuroraElsewhereStop[]> = {
    pc: [],
    phone: [],
};
let downloads: readonly AuroraElsewhereStop[] = [];

export function noteStops(
    device: 'pc' | 'phone',
    stops: readonly AuroraElsewhereStop[]
): void {
    said[device] = stops;
}

export function noteDownloadStop(url: string, at = Date.now()): void {
    downloads = [
        ...downloads.filter((stop) => isRecent(stop, at)),
        { url, at },
    ];
}

/** How many of them the provider may still count on this account. */
export function streamsLetGo(
    account: Pick<StreamAccount, 'username' | 'password'>,
    now = Date.now()
): number {
    return [...said.pc, ...said.phone, ...downloads].filter((stop) => {
        if (!isRecent(stop, now)) return false;
        const its = xtreamAccountOfStream({ streamUrl: stop.url });
        return (
            its?.username === account.username &&
            its.password === account.password
        );
    }).length;
}

function isRecent({ at }: AuroraElsewhereStop, now: number): boolean {
    return now - at < AURORA_PLAYING_STOPPED_MS;
}
