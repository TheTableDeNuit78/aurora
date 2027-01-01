import { Injectable, signal, untracked } from '@angular/core';
import { lacksInternet } from '@iptvnator/shared/interfaces';
import { PHONE_UPRIGHT_MEDIA } from '../season-container/phone-upright';
import {
    PC_POSTER_WIDTH,
    phonePosterWidth,
    tmdbPictureOver,
} from './phone-picture';

/** TMDB's own image host: its posters have no twin to try. */
const TMDB_IMAGE_HOST = 'image.tmdb.org';
/** The size asked of TMDB — the one 59 of 60 dead posters came back in. */
const TMDB_POSTER_BASE = 'https://image.tmdb.org/t/p/w500/';
/**
 * A TMDB poster's file name: 25 to 27 letters and digits, then `.jpg` — the
 * form of 81 911 of the 81 913 image.tmdb.org poster addresses of Hugo's
 * films and series (27 Nov 2026, `piste3/formes-tmdb.txt`). The 32-letter
 * names other sites use (a hash) are not TMDB's.
 */
const TMDB_POSTER_FILE = /^[A-Za-z0-9]{25,27}\.jpg$/;
/** Broken posters of a host, none of its drawn, after which it is dead. */
const DEAD_AFTER_BROKEN = 3;
/** Addresses whose twin is known without taking them apart again; past it, all go. */
const KNOWN_TWINS = 2000;

/**
 * C160 b (Hugo, 27 Nov 2026 at 16:55: « C160 B »): the TMDB address of a
 * poster another site serves under TMDB's file name — 3 170 of Hugo's films
 * point at `dino.proxytx.cloud`, a name that no longer exists, with paths
 * like `/images/movies//4eovOD3B1W4EpPGFdLezjYesVfz.jpg`; the same file on
 * image.tmdb.org came back as a picture 59 times in 60 (piste 3). None for
 * TMDB's own posters, for other file names, or for what is not a web
 * address.
 */
export function tmdbPosterTwin(url: string | null | undefined): string | null {
    if (!url) return null;
    let address: URL;
    try {
        address = new URL(url.trim());
    } catch {
        return null;
    }
    if (address.protocol !== 'http:' && address.protocol !== 'https:') {
        return null;
    }
    if (address.hostname === TMDB_IMAGE_HOST) return null;
    const file = address.pathname.split('/').filter(Boolean).pop() ?? '';
    return TMDB_POSTER_FILE.test(file) ? TMDB_POSTER_BASE + file : null;
}

function hostOf(url: string): string | null {
    try {
        return new URL(url.trim()).host;
    } catch {
        return null;
    }
}

/**
 * C160 b: which address a poster tries first, and which next. Its own, then
 * its TMDB twin ({@link tmdbPosterTwin}) — and the twin first once its site
 * is dead for this session: the following cards of that site no longer
 * lose a broken request each.
 *
 * A page cannot tell a name that no longer exists from a missing file (an
 * image's `error` says neither), so a site counts as dead after
 * {@link DEAD_AFTER_BROKEN} broken posters that had a twin and none drawn;
 * one drawn poster keeps it alive. A twin that breaks still falls back to
 * the poster's own address: nothing is ever worse than one try of each.
 */
@Injectable({ providedIn: 'root' })
export class PosterTwins {
    private readonly hosts = new Map<
        string,
        { broken: number; drawn: boolean }
    >();
    private readonly phone = globalThis.matchMedia?.(PHONE_UPRIGHT_MEDIA);
    private readonly deaths = signal(0);
    private readonly known = new Map<string, string | null>();

    /**
     * How many sites died this session: a template that draws `addresses`
     * reads it to follow a site another list found dead.
     */
    readonly deadSites = this.deaths.asReadonly();

    /** The addresses to try for `url`, in order; none for a blank one. */
    addresses(url: string | null | undefined): readonly string[] {
        if (!url || !url.trim()) return [];
        const twin = this.twinOf(url);
        if (!twin) return [url];
        return this.isDead(url) ? [twin, url] : [url, twin];
    }

    /**
     * 3.23, 5-AFFICHES-TAILLE-CARTE-PC-F8: `addresses` for a card. Each TMDB
     * picture comes first at the size the cards draw, then as given — 92 % of
     * Hugo's films give a 600x900 poster, 79 KB on average, for a card 311
     * dots wide on his phone and 112 to 220 on his PC: 33 KB at w342 (22 Dec
     * 2026, `peser-affiches.cjs`). `phoneWidth`, in CSS pixels, for a card
     * that is not a poster's on a phone; a PC has one width for all. The
     * sheet asks as the cards do: its poster is narrower, and theirs is
     * already there.
     */
    cardAddresses(
        url: string | null | undefined,
        phoneWidth?: number
    ): readonly string[] {
        const given = this.addresses(url);
        const width = this.phone?.matches
            ? (phoneWidth ?? phonePosterWidth(globalThis.screen.width))
            : PC_POSTER_WIDTH;
        const pixels = width * globalThis.devicePixelRatio;
        const all: string[] = [];
        for (const address of given) {
            const sized = tmdbPictureOver(address, pixels);
            if (sized) all.push(sized);
            // One the app made (a twin, a poster found by its name): a file
            // TMDB lacks is missing at every size, so one try.
            if (!sized || !address.startsWith(TMDB_POSTER_BASE))
                all.push(address);
        }
        return all;
    }

    /**
     * `url` broke in an image: counts for its site when it had a twin — not
     * while the device has no network, which says nothing of the site.
     */
    broke(url: string | null | undefined): void {
        if (!url || !tmdbPosterTwin(url) || lacksInternet()) return;
        const host = hostOf(url);
        if (!host) return;
        const seen = this.hosts.get(host) ?? { broken: 0, drawn: false };
        const broken = seen.broken + 1;
        this.hosts.set(host, { ...seen, broken });
        if (!seen.drawn && broken === DEAD_AFTER_BROKEN)
            this.deaths.update((deaths) => deaths + 1);
    }

    /** `url` was drawn: its site is alive. */
    drew(url: string | null | undefined): void {
        if (!url) return;
        const host = hostOf(url);
        if (!host || host === TMDB_IMAGE_HOST) return;
        const seen = this.hosts.get(host) ?? { broken: 0, drawn: false };
        if (!seen.drawn) this.hosts.set(host, { ...seen, drawn: true });
    }

    /**
     * `tmdbPosterTwin`, each address taken apart once: home asks for each
     * card's at every drawing, 15 ms of its opening on a phone
     * (5-TEL-ONGLET-ACCUEIL-LENT-F5).
     */
    private twinOf(url: string): string | null {
        let twin = this.known.get(url);
        if (twin === undefined) {
            if (this.known.size >= KNOWN_TWINS) this.known.clear();
            twin = tmdbPosterTwin(url);
            this.known.set(url, twin);
        }
        return twin;
    }

    private isDead(url: string): boolean {
        if (untracked(this.deaths) === 0) return false;
        const host = hostOf(url);
        const seen = host ? this.hosts.get(host) : undefined;
        return !!seen && !seen.drawn && seen.broken >= DEAD_AFTER_BROKEN;
    }
}
