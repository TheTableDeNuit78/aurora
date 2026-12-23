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
/** The places the PC page knows lost: its films', its phone's, a download's. */
let lostAnywhere: readonly AuroraElsewhereStop[] = [];
let downloads: readonly DownloadEnd[] = [];
/** What the players of the PC and of the phone read now. */
const reading: Record<'pc' | 'phone', readonly string[]> = {
    pc: [],
    phone: [],
};
/** The downloads cut that wait for their place, when each was. */
let cuts: readonly AuroraElsewhereStop[] = [];

interface DownloadEnd extends AuroraElsewhereStop {
    /** Cut or refused by the provider: the place is whoever took it's. */
    lost: boolean;
}

export function noteStops(
    device: 'pc' | 'phone',
    stops: readonly AuroraElsewhereStop[],
    /** What the PC page alone says. */
    losses = lostAnywhere
): void {
    said[device] = stops;
    lostAnywhere = losses;
}

export function noteReading(
    device: 'pc' | 'phone',
    urls: readonly string[]
): void {
    reading[device] = urls;
}

/**
 * How many places of the account this app's players hold now. An episode that
 * has just followed another is counted alone, and the one before stopped a
 * moment ago: taken for the place it left, « Télécharger » pressed in the
 * player would cut the episode playing (idea 146).
 */
export function streamsReading(account: Account): number {
    return [...reading.pc, ...reading.phone].filter((url) =>
        isOn(account, { url })
    ).length;
}

export function noteDownloadStop(
    url: string,
    lost = false,
    at = Date.now()
): void {
    downloads = [
        ...downloads.filter((stop) => isRecent(stop, at)),
        { url, lost, at },
    ];
}

/**
 * How many of them the provider may still count on this account. Those from
 * before a stream of Hugo's lost its place there count no more: the provider
 * keeps the newest connection, so what it counts since is whoever cut it.
 * `withinMs`: only those stopped that lately.
 */
export function streamsLetGo(
    account: Account,
    now = Date.now(),
    withinMs = AURORA_PLAYING_STOPPED_MS
): number {
    const lostAt = lastLoss(account, now);
    return [...said.pc, ...said.phone, ...downloads].filter(
        (stop) =>
            isRecent(stop, now, withinMs) &&
            stop.at > lostAt &&
            isOn(account, stop)
    ).length;
}

/** Cut, a download waits for its place: the page hears of it before its end. */
export function noteDownloadCut(url: string, at = Date.now()): void {
    cuts = [...cuts.filter((cut) => isRecent(cut, at)), { url, at }];
}

/**
 * The places the downloads lost a moment ago, for the page: its own stops
 * from before hide whoever took them (3R-PLACE-PERDUE-ARRETS-D-AVANT-F1).
 */
export function downloadsCut(now = Date.now()): AuroraElsewhereStop[] {
    return [...cuts, ...downloads.filter(({ lost }) => lost)]
        .filter((cut) => isRecent(cut, now))
        .map(({ url, at }) => ({ url, at }));
}

/** Hugo has just lost a place there: somebody may still have it. */
export function placeLostLately(account: Account, now = Date.now()): boolean {
    return lastLoss(account, now) > 0;
}

type Account = Pick<StreamAccount, 'username' | 'password'>;

/** 0 without any. */
function lastLoss(account: Account, now: number): number {
    return Math.max(
        0,
        ...[...downloads.filter(({ lost }) => lost), ...lostAnywhere]
            .filter((loss) => isRecent(loss, now) && isOn(account, loss))
            .map(({ at }) => at)
    );
}

function isOn(
    account: Account,
    { url }: Pick<AuroraElsewhereStop, 'url'>
): boolean {
    const its = xtreamAccountOfStream({ streamUrl: url });
    return (
        its?.username === account.username && its.password === account.password
    );
}

function isRecent(
    { at }: AuroraElsewhereStop,
    now: number,
    withinMs = AURORA_PLAYING_STOPPED_MS
): boolean {
    return now - at < withinMs;
}
