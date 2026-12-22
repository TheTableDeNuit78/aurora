/**
 * S2-16: the English words a sheet showed in a French app — a genre
 * (« Reality », seen on a series' sheet in the exe on 23 Nov 2026) and the
 * cast's roles (« Uncle Jules », « Aunt Rose » on « Le Château de ma mère »).
 * Providers write their genres in English, TMDB leaves several series genres
 * untranslated in French (« Reality », « Kids », « Soap », « Talk ») and
 * writes every role as the credit was entered. Only the words below are
 * French-worded; a name, or any word not listed, stays as written.
 */

function isFrench(language: string | null | undefined): boolean {
    return /^fr\b/i.test(language?.trim() ?? '');
}

function wordKey(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/\s+and\s+/g, ' & ')
        .replace(/\s+/g, ' ');
}

/** English genre → its French name, TMDB's when TMDB has one. */
const FRENCH_GENRES: Readonly<Record<string, string>> = {
    action: 'Action',
    adventure: 'Aventure',
    'action & adventure': 'Action & Aventure',
    'action-adventure': 'Action & Aventure',
    animation: 'Animation',
    biography: 'Biographie',
    comedy: 'Comédie',
    crime: 'Crime',
    documentary: 'Documentaire',
    drama: 'Drame',
    family: 'Familial',
    fantasy: 'Fantastique',
    history: 'Histoire',
    horror: 'Horreur',
    kids: 'Enfants',
    music: 'Musique',
    musical: 'Comédie musicale',
    mystery: 'Mystère',
    news: 'Actualités',
    reality: 'Téléréalité',
    'reality-tv': 'Téléréalité',
    'reality tv': 'Téléréalité',
    'reality show': 'Téléréalité',
    'reality shows': 'Téléréalité',
    romance: 'Romance',
    'science fiction': 'Science-Fiction',
    'science-fiction': 'Science-Fiction',
    'sci-fi': 'Science-Fiction',
    'sci-fi & fantasy': 'Science-Fiction & Fantastique',
    'science fiction & fantasy': 'Science-Fiction & Fantastique',
    soap: 'Feuilleton',
    sport: 'Sport',
    sports: 'Sport',
    suspense: 'Suspense',
    talk: 'Talk-show',
    'talk show': 'Talk-show',
    thriller: 'Thriller',
    'tv movie': 'Téléfilm',
    war: 'Guerre',
    'war & politics': 'Guerre & Politique',
    western: 'Western',
};

/** A genre's name in the app's language: French-worded when listed. */
export function sheetGenreName(
    name: string,
    language: string | null | undefined
): string {
    const trimmed = name.trim();
    if (!isFrench(language)) return trimmed;
    return FRENCH_GENRES[wordKey(trimmed)] ?? trimmed;
}

/**
 * A provider's genre list (« Drama, Comedy / Reality »), split and named
 * in the app's language, each name once.
 */
export function sheetGenreNames(
    value: string | null | undefined,
    language: string | null | undefined
): string[] {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const part of (value ?? '').split(/[,/|]/)) {
        const name = sheetGenreName(part, language);
        const key = name.toLowerCase();
        if (!name || seen.has(key)) continue;
        seen.add(key);
        names.push(name);
    }
    return names;
}

/** A role that is only one of TMDB's words. */
const FRENCH_WHOLE_ROLES: Readonly<Record<string, string>> = {
    self: 'Dans son propre rôle',
    himself: 'Dans son propre rôle',
    herself: 'Dans son propre rôle',
    themselves: 'Dans leur propre rôle',
    narrator: 'Narration',
    voice: 'Voix',
    // S2-cases-f5-self-host: a show's jobs, as « Narration » is, worded by
    // the job, not the person — TMDB's role says no gender. « Guest » and
    // « Contestant » (« Invité », « Candidat ») would need one: left out.
    host: 'Présentation',
    'co-host': 'Coprésentation',
    presenter: 'Présentation',
    judge: 'Juge',
};

/** TMDB's notes in brackets after a role. */
const FRENCH_ROLE_NOTES: Readonly<Record<string, string>> = {
    voice: 'voix',
    uncredited: 'non crédité',
    'archive footage': "images d'archives",
};

/** A title before a name, only when a capitalized name follows it. */
const FRENCH_ROLE_TITLES: readonly [RegExp, string][] = [
    [/^Uncle\s+(?=\p{Lu})/u, 'Oncle '],
    [/^Aunt\s+(?=\p{Lu})/u, 'Tante '],
    [/^Mrs\.?\s+(?=\p{Lu})/u, 'Mme '],
    [/^Mr\.?\s+(?=\p{Lu})/u, 'M. '],
    [/^Judge\s+(?=\p{Lu})/u, 'Juge '],
];

/**
 * « Self - Host »: TMDB's role, then its job, apart. Only a dash with spaces
 * on both sides cuts (never « Co-Host », « Jean-Pierre »), and the separator
 * comes back as it was written.
 */
const ROLE_DASH = /(\s+[-–]\s+)/u;

function frenchRolePart(part: string): string {
    let rest = part.trim();
    const notes: string[] = [];
    // « Mara (voice) (uncredited) »: the notes come off from the end.
    for (;;) {
        const note = /\s*\(([^()]+)\)\s*$/u.exec(rest);
        const french = note ? FRENCH_ROLE_NOTES[wordKey(note[1])] : undefined;
        if (!note || !french) break;
        notes.unshift(`(${french})`);
        rest = rest.slice(0, note.index).trim();
    }
    let role = FRENCH_WHOLE_ROLES[wordKey(rest)] ?? rest;
    if (role === rest) {
        for (const [title, french] of FRENCH_ROLE_TITLES) {
            role = role.replace(title, french);
        }
    }
    return [role, ...notes].filter((piece) => piece.length > 0).join(' ');
}

/**
 * A cast member's role in the app's language: TMDB's own words
 * French-worded (« Self » → « Dans son propre rôle », « (voice) » →
 * « (voix) », « Uncle Jules » → « Oncle Jules »), the character's name kept.
 * Several roles stay joined by « / », and each side of a spaced dash
 * (« Self - Host » → « Dans son propre rôle - Présentation ») is worded alone.
 */
export function sheetRoleName(
    character: string,
    language: string | null | undefined
): string {
    const trimmed = character.trim();
    if (!isFrench(language)) return trimmed;
    return trimmed
        .split(' / ')
        .map((part) =>
            part
                .split(ROLE_DASH)
                .map((piece, index) =>
                    index % 2 === 1 ? piece : frenchRolePart(piece)
                )
                .join('')
        )
        .join(' / ');
}
