import {
    AURORA_PLAYING_STOPPED_MS,
    xtreamAccountOfStream,
    type AuroraElsewhereStop,
    type StreamAccount,
} from '@iptvnator/shared/interfaces';

/**
 * What this app's downloads leave on the account, for « Compte plein »: the
 * provider still counts each for about 5 min, and one it cut is somebody
 * else's place (3R-PLACE-PERDUE-ARRETS-D-AVANT-F1). And what Hugo watches, here
 * or on his phone, which a download never cuts (`download-place.ts`). In this
 * process's memory only.
 */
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

export function noteReading(
    device: 'pc' | 'phone',
    urls: readonly string[]
): void {
    reading[device] = urls;
}

/** How many places of the account this app's players hold now. */
export function streamsReading(account: Account): number {
    return [...reading.pc, ...reading.phone].filter((url) => isOn(account, url))
        .length;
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

/**
 * The downloads that left a place of Hugo's a moment ago, for his phone: its
 * « Compte plein » took it for another device's, never for the film his PC
 * had just downloaded (DEFAUT-COMPTE-PLEIN-APRES-TELECHARGEMENT).
 */
export function downloadsEnded(now = Date.now()): AuroraElsewhereStop[] {
    return downloads
        .filter((end) => !end.lost && isRecent(end, now))
        .map(({ url, at }) => ({ url, at }));
}

type Account = Pick<StreamAccount, 'username' | 'password'>;

function isOn(account: Account, url: string): boolean {
    const its = xtreamAccountOfStream({ streamUrl: url });
    return (
        its?.username === account.username && its.password === account.password
    );
}

function isRecent({ at }: AuroraElsewhereStop, now: number): boolean {
    return now - at < AURORA_PLAYING_STOPPED_MS;
}
