/**
 * The logos and posters whose site moved (idea 55, « moins de chaînes sans
 * logo »).
 *
 * A provider that changes its picture server leaves the old addresses in its
 * lists. At Hugo's (23 Dec 2026), 7 332 channels of 21 855 and 3 500 films
 * and series pointed to three sites that no longer answer, while the site of
 * its other logos holds the same pictures under the same paths (120 asked,
 * 120 found). So a picture asked of an old site goes to the new one, in the
 * network of the app: every screen gains it, and nothing stored changes.
 *
 * Which sites moved is found at rest (`moved-pictures.instance.ts`) and kept,
 * so that the next launch redirects from its first picture.
 */
import type { PictureSite } from '../database/operations/picture-sites.operations';
import { beforeRequestsOf } from './before-request';
import { MOVED_PICTURE_SITES, store } from './store.service';

/** Each site that stopped, and the one that holds its pictures now. */
export type MovedSites = Readonly<Record<string, string>>;

/** `other`: the site is there, but gave no picture. */
export type PictureAnswer = 'picture' | 'other' | 'silent';

type Ask = (address: string) => Promise<PictureAnswer>;

/** The new site is looked for among the account's busiest logo sites. */
const NEW_SITES_TRIED = 3;
/** A site that shows a picture for this one says yes to everything. */
const NO_SUCH_PICTURE = '/aurora-no-such-picture.png';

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

/** What the last search found, read back from the settings: only whole sites. */
export function keptMovedSites(): MovedSites {
    const isSite = (value: unknown) =>
        typeof value === 'string' && /^https?:\/\/[^/\s*]+$/.test(value);
    return Object.fromEntries(
        Object.entries(store.get(MOVED_PICTURE_SITES) ?? {}).filter(
            ([from, to]) => isSite(from) && isSite(to)
        )
    );
}

/** The sites in force. */
let movedSites: MovedSites = {};

/**
 * Where this picture is now. For the pages, the network of the app asks it;
 * whoever is outside them (the TV fetches its poster itself) asks it here.
 */
export function pictureAddress(url: string): string {
    if (!URL.canParse(url)) return url;
    const { origin, pathname, search } = new URL(url);
    const to = movedSites[origin];
    return to ? to + pathname + search : url;
}

/** The pictures alone: none is looked at while no site moved. */
export function redirectMovedPictures(moved: MovedSites): void {
    movedSites = moved;
    if (Object.keys(moved).length === 0) {
        beforeRequestsOf('image', null);
        return;
    }
    beforeRequestsOf('image', ({ url }) => {
        const now = pictureAddress(url);
        return now === url ? {} : { redirectURL: now };
    });
}
