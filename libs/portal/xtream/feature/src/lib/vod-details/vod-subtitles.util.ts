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
    const record = asRecord(details);
    const listed =
        asList(asRecord(record?.['movie_data'])?.['subtitles']) ??
        asList(asRecord(record?.['info'])?.['subtitles']);
    const tracks = (listed ?? []).filter(hasAddress);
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

function hasAddress(track: unknown): boolean {
    if (typeof track === 'string') {
        return track.trim() !== '';
    }
    const entry = asRecord(track);
    return Boolean(entry && (text(entry['url']) ?? text(entry['href'])));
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
