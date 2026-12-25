import { open } from 'node:fs/promises';
import { SaxesParser } from 'saxes';

/** What a `.nfo` of Kodi, Jellyfin, Plex or Radarr says of what it is beside. */
export interface NfoFacts {
    readonly kind?: 'film' | 'episode' | 'series';
    /** The film's, the episode's or the series' own. */
    readonly title?: string;
    readonly seriesTitle?: string;
    readonly year?: number;
    readonly season?: number;
    readonly episode?: number;
    /** TMDB's number of that same film, episode or series. */
    readonly tmdbId?: number;
}

const KINDS: Readonly<Record<string, NfoFacts['kind']>> = {
    episodedetails: 'episode',
    movie: 'film',
    tvshow: 'series',
};

/** Kodi takes a bare address too, alone or after the XML. */
const TMDB_ADDRESS = /themoviedb\.org\/(movie|tv)\/(\d+)/i;

/** One is a few KB; past that, whatever has this name is not one. */
const MOST_BYTES = 256 * 1024;

/** `{}` when it is gone, unreadable, or says nothing. */
export async function readNfoFile(path: string): Promise<NfoFacts> {
    try {
        const file = await open(path, 'r');
        try {
            const size = Math.min((await file.stat()).size, MOST_BYTES);
            const bytes = Buffer.alloc(size);
            const { bytesRead } = await file.read(bytes, 0, size, 0);
            return readNfo(bytes.toString('utf8', 0, bytesRead));
        } finally {
            await file.close();
        }
    } catch {
        return {};
    }
}

/**
 * Only the first title told of, and only its own lines: the actors, the saga
 * and the file's details have names and numbers too.
 */
export function readNfo(text: string): NfoFacts {
    const said = new Map<string, string>();
    const open: string[] = [];
    let kind: NfoFacts['kind'];
    let rootOver = false;
    let value = '';
    const isOwnLine = () => open.length === 2 && kind && !rootOver;

    const parser = new SaxesParser({ fragment: true });
    parser.on('opentag', ({ attributes, name }) => {
        const tag = name.toLowerCase();
        open.push(
            tag === 'uniqueid' && attributes['type'] === 'tmdb' ? 'tmdbid' : tag
        );
        if (open.length === 1 && !rootOver) kind = KINDS[tag];
        value = '';
    });
    const add = (more: string) => {
        value += more;
    };
    parser.on('text', add);
    parser.on('cdata', add);
    parser.on('closetag', () => {
        const tag = open[open.length - 1];
        const line = value.trim();
        if (isOwnLine() && line && !said.has(tag)) said.set(tag, line);
        open.pop();
        if (open.length === 0 && kind) rootOver = true;
        value = '';
    });
    // Cut short or written by hand: what was read before still counts.
    parser.on('error', () => undefined);
    try {
        parser.write(text.replace(/^\uFEFF/, '')).close();
    } catch {
        // Same.
    }

    const address = TMDB_ADDRESS.exec(text);
    const addressKind = address?.[1].toLowerCase() === 'tv' ? 'series' : 'film';
    const tmdbId =
        numberIn(said.get('tmdbid')) ||
        (address && (!kind || kind === addressKind)
            ? Number(address[2])
            : undefined);
    return withoutEmpty({
        kind: kind ?? (address ? addressKind : undefined),
        title: said.get('title') ?? said.get('originaltitle'),
        seriesTitle: said.get('showtitle'),
        year:
            numberIn(said.get('year')) ||
            numberIn(said.get('premiered')?.slice(0, 4)),
        season: numberIn(said.get('season')),
        episode: numberIn(said.get('episode')),
        tmdbId,
    });
}

function numberIn(text: string | undefined): number | undefined {
    return text && /^\d+$/.test(text) ? Number(text) : undefined;
}

function withoutEmpty(facts: NfoFacts): NfoFacts {
    return Object.fromEntries(
        Object.entries(facts).filter(([, value]) => value !== undefined)
    );
}
