/**
 * The logos and posters whose site moved (idea 55, « moins de chaînes sans
 * logo »; 4.66 on the phone): the rule of both apps.
 *
 * A provider that changes its picture server leaves the old addresses in its
 * lists. At Hugo's (23 Dec 2026), 7 332 channels of 21 855 and 3 500 films
 * and series pointed to three sites that no longer answer, while the site of
 * its other logos holds the same pictures under the same paths (120 asked,
 * 120 found). So a picture of an old site is asked of the new one: by the
 * network of the app on the PC (`moved-pictures.ts`), as the page sets an
 * address on the phone (`phone-moved-pictures.ts`). Every screen gains it,
 * and nothing stored changes.
 *
 * Never through the index: the startup would carry it.
 */

/** One site (« http://host:port ») the pictures of an account come from. */
export interface PictureSite {
    readonly site: string;
    readonly pictures: number;
    /** How many of them are a channel's logo. */
    readonly logos: number;
    /** Three of its addresses, without the site, taken far apart. */
    readonly paths: readonly string[];
}

/** Each site that stopped, and the one that holds its pictures now. */
export type MovedSites = Readonly<Record<string, string>>;

/** `other`: the site is there, but gave no picture. */
export type PictureAnswer = 'picture' | 'other' | 'silent';

type Ask = (address: string) => Promise<PictureAnswer>;

/** Under this, a site is not worth a question. */
const PICTURES_OF_A_SITE = 50;
const SAMPLED_AT = [1, 25, PICTURES_OF_A_SITE];
const SITE = /^(https?:\/\/[^/\s]+)(\/\S+)$/i;
/** The new site is looked for among the account's busiest logo sites. */
const NEW_SITES_TRIED = 3;
/** A site that shows a picture for this one says yes to everything. */
const NO_SUCH_PICTURE = '/aurora-no-such-picture.png';

function parsed(address: string): URL | null {
    try {
        return new URL(address);
    } catch {
        return null;
    }
}

/** Where the pictures of one account come from, told row after row. */
export class PictureSites {
    private readonly seen = new Map<
        string,
        { pictures: number; logos: number; paths: string[] }
    >();

    /** `logo`: a channel's. */
    add(picture: string | null | undefined, logo: boolean): void {
        const [, site, path] = SITE.exec(picture?.trim() ?? '') ?? [];
        if (!site) return;
        const seen = this.seen.get(site) ?? {
            pictures: 0,
            logos: 0,
            paths: [],
        };
        this.seen.set(site, seen);
        seen.pictures += 1;
        if (logo) seen.logos += 1;
        if (SAMPLED_AT.includes(seen.pictures)) seen.paths.push(path);
    }

    list(): PictureSite[] {
        const sites: PictureSite[] = [];
        for (const [written, seen] of this.seen) {
            // As the browser writes it: no default port, no capital.
            const site = parsed(written)?.origin;
            if (site && seen.pictures >= PICTURES_OF_A_SITE)
                sites.push({ site, ...seen });
        }
        return sites;
    }
}

/** Where this picture is now. */
export function pictureAddressNow(url: string, moved: MovedSites): string {
    const address = parsed(url);
    const to = address && moved[address.origin];
    return to ? to + address.pathname + address.search : url;
}

/** What a search left, read back: only whole sites. */
export function wholeSites(kept: unknown): MovedSites {
    const isSite = (value: unknown): value is string =>
        typeof value === 'string' && /^https?:\/\/[^/\s*]+$/.test(value);
    const sites: Record<string, string> = {};
    for (const [from, to] of Object.entries(kept ?? {}))
        if (isSite(from) && isSite(to)) sites[from] = to;
    return sites;
}

const isSilent = async (ask: Ask, { site, paths }: PictureSite) => {
    for (const path of paths) {
        if ((await ask(site + path)) !== 'silent') return false;
    }
    return true;
};

const holdsMostOf = async (
    ask: Ask,
    site: string,
    paths: readonly string[]
) => {
    const answers = await Promise.all(paths.map((path) => ask(site + path)));
    const found = answers.filter((answer) => answer === 'picture').length;
    return found * 2 > paths.length;
};

/** The first of `sites` that holds most of these pictures, and not everything. */
const newSiteOf = async (
    ask: Ask,
    paths: readonly string[],
    sites: readonly string[]
): Promise<string | undefined> => {
    const folder = paths[0].slice(0, paths[0].lastIndexOf('/'));
    for (const site of sites) {
        if (
            (await holdsMostOf(ask, site, paths)) &&
            (await ask(site + folder + NO_SUCH_PICTURE)) !== 'picture'
        ) {
            return site;
        }
    }
    return undefined;
};

/**
 * The sites that moved, account by account. What was found before (`known`)
 * stays without a new question while the old site is silent and the new one
 * answers, and stays too while the new one is silent: a network that is down
 * proves nothing. An old site that answers again is let go.
 */
export async function findMovedSites(
    accounts: readonly (readonly PictureSite[])[],
    ask: Ask,
    known: MovedSites
): Promise<MovedSites> {
    const moved: Record<string, string> = {};
    for (const sites of accounts) {
        const silent = await Promise.all(
            sites.map((site) => isSilent(ask, site))
        );
        const alive = sites.filter((_, index) => !silent[index]);
        const newSites = alive
            .filter(({ logos }) => logos > 0)
            .sort((a, b) => b.logos - a.logos)
            .slice(0, NEW_SITES_TRIED)
            .map(({ site }) => site);
        for (const { site, paths } of sites.filter((_, i) => silent[i])) {
            const kept = known[site];
            if (newSites.includes(kept)) {
                moved[site] = kept;
                continue;
            }
            const found = await newSiteOf(ask, paths, newSites);
            if (found) moved[site] = found;
            else if (kept && !alive.some((other) => other.site === kept)) {
                moved[site] = kept;
            }
        }
    }
    return moved;
}

/**
 * What the phone's searches found, by account, in its `localStorage`; also the
 * event told to the page when one changes it.
 */
export const PHONE_MOVED_PICTURES = 'aurora.moved-pictures';

export interface PhoneMovedPictures {
    /** When this account was last searched. */
    readonly at: number;
    readonly sites: MovedSites;
}

export function phoneMovedPictures(
    storage: Pick<Storage, 'getItem'>
): Record<string, PhoneMovedPictures> {
    const all: Record<string, PhoneMovedPictures> = {};
    try {
        const kept = JSON.parse(storage.getItem(PHONE_MOVED_PICTURES) ?? '{}');
        for (const [playlistId, found] of Object.entries(kept ?? {})) {
            const { at, sites } = (found ?? {}) as Partial<PhoneMovedPictures>;
            if (typeof at === 'number')
                all[playlistId] = { at, sites: wholeSites(sites) };
        }
    } catch {
        /* unreadable: searched again */
    }
    return all;
}

/** `null`: the account leaves. */
export function keepPhoneMovedPictures(
    storage: Pick<Storage, 'getItem' | 'setItem'>,
    playlistId: string,
    found: PhoneMovedPictures | null
): void {
    const all = phoneMovedPictures(storage);
    if (found) all[playlistId] = found;
    else if (all[playlistId]) delete all[playlistId];
    else return;
    try {
        storage.setItem(PHONE_MOVED_PICTURES, JSON.stringify(all));
    } catch {
        return; // no room: searched again at the next opening
    }
    globalThis.dispatchEvent(new Event(PHONE_MOVED_PICTURES));
}
