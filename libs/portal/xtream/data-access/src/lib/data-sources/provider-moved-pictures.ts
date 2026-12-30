import { heavyWaits, lacksInternet } from '@iptvnator/shared/interfaces';
import {
    findMovedSites,
    keepPhoneMovedPictures,
    phoneMovedPictures,
    PictureSites,
    type PictureAnswer,
} from '@iptvnator/shared/interfaces/moved-picture-sites';
import { PROVIDER_LISTS_DAY_MS } from './provider-catalog-head';
import { readProviderLists } from './provider-catalog-parts';
import { untouched } from './provider-catalog-quiet';
import type { PwaCatalogStore } from './pwa-catalog-cache';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';
import { XTREAM_CONTENT_TYPES } from './xtream-data-source.interface';

const ANSWER_MS = 6_000;

type MovedPicturesOwner = Pick<
    PwaXtreamDataSource,
    'catalogReloadGate' | 'getPlaylist'
>;

/** The accounts being searched. */
const searching = new Set<string>();

/**
 * 4.66: which picture sites of this account moved (`moved-picture-sites`),
 * from the lists kept on this phone. Once a day, once neither a film nor his
 * finger is there, never where the big downloads wait. What it finds serves
 * from the next picture on (`phone-moved-pictures.ts`), and from the first one
 * of the next opening. Whatever fails, the next lists search again.
 */
export function lookForMovedPictures(
    owner: MovedPicturesOwner,
    store: PwaCatalogStore,
    playlistId: string
): void {
    searchMovedPictures(owner, store, playlistId).catch(() => undefined);
}

async function searchMovedPictures(
    owner: MovedPicturesOwner,
    store: PwaCatalogStore,
    playlistId: string
): Promise<void> {
    const last = phoneMovedPictures(localStorage)[playlistId];
    // A clock set back never puts it off for good.
    if (last && Math.abs(Date.now() - last.at) < PROVIDER_LISTS_DAY_MS) return;
    if (searching.has(playlistId)) return;
    searching.add(playlistId);
    try {
        await untouched(owner.catalogReloadGate);
        if (heavyWaits() || lacksInternet()) return;
        const pictures = new PictureSites();
        let whole = true;
        for (const type of XTREAM_CONTENT_TYPES) {
            const kept = await readProviderLists(
                owner,
                store,
                playlistId,
                type,
                (rows) => {
                    for (const { poster_url } of rows)
                        pictures.add(poster_url, type === 'live');
                }
            );
            if (!kept) whole = false;
        }
        let answered = false;
        const sites = await findMovedSites(
            [pictures.list()],
            async (address) => {
                const answer = await askPicture(address);
                if (answer !== 'silent') answered = true;
                return answer;
            },
            last?.sites ?? {}
        );
        // Nothing at all answered: the network, not the sites. And the account
        // may have left meanwhile.
        if (answered && (await owner.getPlaylist(playlistId)))
            keepPhoneMovedPictures(localStorage, playlistId, {
                // Lists still on their way: searched again once they are here.
                at: whole ? Date.now() : 0,
                sites,
            });
    } finally {
        searching.delete(playlistId);
    }
}

/** A page cannot read another site's answer: whether one came, then a picture. */
async function askPicture(address: string): Promise<PictureAnswer> {
    const asking = new AbortController();
    const timer = setTimeout(() => asking.abort(), ANSWER_MS);
    try {
        await fetch(address, {
            mode: 'no-cors',
            // What the browser kept of a site says nothing of the site.
            cache: 'no-store',
            credentials: 'omit',
            signal: asking.signal,
        });
    } catch {
        return 'silent';
    } finally {
        clearTimeout(timer);
        // Its first words are enough.
        asking.abort();
    }
    return (await isPicture(address)) ? 'picture' : 'other';
}

function isPicture(address: string): Promise<boolean> {
    return new Promise((resolve) => {
        const image = new Image();
        const timer = setTimeout(() => resolve(false), ANSWER_MS);
        const end = (shown: boolean) => {
            clearTimeout(timer);
            resolve(shown);
        };
        image.onload = () => end(true);
        image.onerror = () => end(false);
        // Neither `src` nor `setAttribute`: the page sends those to the new
        // site already, and the old one would seem to answer.
        const src = document.createAttribute('src');
        src.value = address;
        image.setAttributeNode(src);
    });
}
