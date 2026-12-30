/**
 * The logos and posters whose site moved (idea 55, « moins de chaînes sans
 * logo »): the rule is `moved-picture-sites`, shared with the phone. Here, a
 * picture asked of an old site goes to the new one in the network of the app:
 * every screen gains it, and nothing stored changes.
 *
 * Which sites moved is found at rest (`moved-pictures.instance.ts`) and kept,
 * so that the next launch redirects from its first picture.
 */
import {
    pictureAddressNow,
    wholeSites,
    type MovedSites,
} from '@iptvnator/shared/interfaces/moved-picture-sites';
import { beforeRequestsOf } from './before-request';
import { MOVED_PICTURE_SITES, store } from './store.service';

export type { MovedSites };

/** What the last search found, read back from the settings. */
export const keptMovedSites = (): MovedSites =>
    wholeSites(store.get(MOVED_PICTURE_SITES));

/** The sites in force. */
let movedSites: MovedSites = {};

/**
 * Where this picture is now. For the pages, the network of the app asks it;
 * whoever is outside them (the TV fetches its poster itself) asks it here.
 */
export const pictureAddress = (url: string): string =>
    pictureAddressNow(url, movedSites);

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
