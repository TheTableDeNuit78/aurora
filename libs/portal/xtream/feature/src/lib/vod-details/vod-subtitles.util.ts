import { languageDisplayNames } from '@iptvnator/shared/interfaces';

/**
 * Idea 6 (CHOISIES.md:29): the subtitles a provider lists for a film —
 * `movie_data.subtitles`, else `info.subtitles`, as the old app read them
 * (client.ts:1155-1170). An entry counts when it has an address (a text, or
 * an object's `url` / `href`): one without is nothing to offer. Its
 * `language` names it when it can. The sheet says only what is listed — the
 * player is not handed these files (nothing in the portals reads them).
 */
export interface VodSubtitleLanguages {
    /** Each language once, in the provider's order, in the app's language. */
    readonly names: readonly string[];
}

/** Codes that mean « a subtitle », not a language. */
const NO_LANGUAGE = new Set(['sub', 'subs', 'und', 'unk', 'unknown', 'mul']);

export function vodSubtitleLanguages(
    details: unknown,
    uiLanguage: string
): VodSubtitleLanguages | null {
    const tracks = listedTracks(details).filter(hasAddress);
    if (!tracks.length) {
        return null;
    }

    const namer = languageNamer(uiLanguage);
    const names: string[] = [];
    for (const track of tracks) {
        const language =
            typeof track === 'object' && track
                ? text((track as Record<string, unknown>)['language'])
                : null;
        const name = language ? namer(language) : null;
        if (
            name &&
            !names.some(
                (known) =>
                    known.toLocaleLowerCase() === name.toLocaleLowerCase()
            )
        ) {
            names.push(name);
        }
    }
    return { names };
}

/** One subtitle as a download sends it to the PC. */
export interface VodSubtitleDownload {
    readonly language: string | null;
    readonly url: string;
}

/**
 * 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous titre a
 * part fait le faire »): the same tracks the sheet names, as the download
 * sends them — each address once, with its language when the provider gives
 * one. The PC checks them again (http(s) only, 16 at most): this only reads.
 */
export function vodSubtitleDownloads(details: unknown): VodSubtitleDownload[] {
    const seen = new Set<string>();
    const result: VodSubtitleDownload[] = [];
    for (const track of listedTracks(details)) {
        const url = addressOf(track);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        const entry = asRecord(track);
        result.push({ language: entry ? text(entry['language']) : null, url });
    }
    return result;
}

/** `movie_data.subtitles`, else `info.subtitles`, as the old app read them. */
function listedTracks(details: unknown): unknown[] {
    const record = asRecord(details);
    return (
        asList(asRecord(record?.['movie_data'])?.['subtitles']) ??
        asList(asRecord(record?.['info'])?.['subtitles']) ??
        []
    );
}

/** A text, or an object's `url` / `href`. */
function addressOf(track: unknown): string | null {
    if (typeof track === 'string') {
        return text(track);
    }
    const entry = asRecord(track);
    return entry ? (text(entry['url']) ?? text(entry['href'])) : null;
}

function hasAddress(track: unknown): boolean {
    return addressOf(track) !== null;
}

/**
 * « fr », « fra », « fre », « pt-BR » → « français », « portugais
 * brésilien » in French (Unicode knows ISO 639-2's bibliographic codes too:
 * « fre », « ger », measured on 22 Nov 2026); a name written out (« French »)
 * stays as written; a code that names no language (« sub ») names nothing.
 */
function languageNamer(uiLanguage: string): (raw: string) => string | null {
    // Typed once for the ES2018 web build (language-display-names.ts).
    const nameOf = languageDisplayNames(uiLanguage || 'en');
    return (raw) => {
        const code = raw.trim().replace(/_/g, '-');
        const lower = code.toLowerCase();
        if (NO_LANGUAGE.has(lower)) {
            return null;
        }
        if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(code)) {
            return raw.trim();
        }
        return nameOf?.(lower) ?? null;
    };
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function asList(value: unknown): unknown[] | null {
    return Array.isArray(value) && value.length ? value : null;
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null;
}
