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

/**
 * 3B-ROLES-C192B (Hugo 29 Nov 2026 at 07:59): a table's own word for a key.
 * A plain lookup gave `Object.prototype`'s for « constructor » or
 * « __proto__ » — a role shown as a function's text, a genre list that threw.
 */
function ownWord(
    table: Readonly<Record<string, string>>,
    key: string
): string | undefined {
    return Object.prototype.hasOwnProperty.call(table, key)
        ? table[key]
        : undefined;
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
    return ownWord(FRENCH_GENRES, wordKey(trimmed)) ?? trimmed;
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

/*
 * 3B-ROLES-C192B (Hugo 29 Nov 2026 at 07:59, choice C192 b): « translate only
 * safe words, alone or after a comma ». TMDB sends the cast's roles in
 * English even for a French sheet (« François, father of Lili », « Dominique,
 * gardener » on « Le Château de ma mère »). Only words that are never a first
 * name nor a known character are listed: « Joy », « Anxiety », « Disgust »
 * (Inside Out), « Hope », « Grace », « Will »… stay as written. TMDB says no
 * gender: an English word that carries none takes the French masculine, or a
 * French word said of both (« Médecin », « Journaliste ») when there is one;
 * an English word that carries it keeps it (« Waitress » → « Serveuse »).
 * Written lowercase; the first letter follows the English one.
 */

/** Family words: alone, after a comma, or before « of » and a name. */
const FRENCH_ROLE_KIN: Readonly<Record<string, string>> = {
    father: 'père',
    mother: 'mère',
    son: 'fils',
    daughter: 'fille',
    brother: 'frère',
    sister: 'sœur',
    uncle: 'oncle',
    aunt: 'tante',
    cousin: 'cousin',
    nephew: 'neveu',
    niece: 'nièce',
    grandfather: 'grand-père',
    grandmother: 'grand-mère',
    grandson: 'petit-fils',
    granddaughter: 'petite-fille',
    husband: 'mari',
    // « Femme » is « woman » too: « Épouse » says only « wife ».
    wife: 'épouse',
    widow: 'veuve',
    widower: 'veuf',
    stepfather: 'beau-père',
    stepmother: 'belle-mère',
    'father-in-law': 'beau-père',
    'mother-in-law': 'belle-mère',
    boyfriend: 'petit ami',
    girlfriend: 'petite amie',
};

/**
 * A family's own names for its people, only as the whole role (« Mom » on
 * « Vice-versa 2 »): « Mom's friend » never becomes « Maman's friend ».
 */
const FRENCH_ALONE_ROLE_WORDS: Readonly<Record<string, string>> = {
    mom: 'maman',
    mum: 'maman',
    mommy: 'maman',
    dad: 'papa',
    daddy: 'papa',
    grandma: 'mamie',
    grandpa: 'papi',
};

/**
 * Jobs and people, alone or after a comma. Left out on purpose: « Nurse »
 * (its French needs the gender), « Bartender » (kept as written since
 * S2-cases-f5-self-host), « Baker », « Butler », « Cook », « Hunter »… (also
 * surnames), « Boy » (a first name in Boy, 2010), « Count », « Colonel »,
 * « Captain » (titles before a name).
 */
const FRENCH_ROLE_WORDS: Readonly<Record<string, string>> = {
    man: 'homme',
    woman: 'femme',
    'old man': 'vieil homme',
    'old woman': 'vieille femme',
    'young man': 'jeune homme',
    'young woman': 'jeune femme',
    'young boy': 'jeune garçon',
    'young girl': 'jeune fille',
    'little boy': 'petit garçon',
    'little girl': 'petite fille',
    neighbor: 'voisin',
    neighbour: 'voisin',
    gardener: 'jardinier',
    doctor: 'médecin',
    surgeon: 'chirurgien',
    policeman: 'policier',
    policewoman: 'policière',
    'police officer': 'policier',
    inspector: 'inspecteur',
    sheriff: 'shérif',
    soldier: 'soldat',
    guard: 'garde',
    'prison guard': 'gardien de prison',
    'security guard': 'agent de sécurité',
    prisoner: 'prisonnier',
    priest: 'prêtre',
    nun: 'religieuse',
    teacher: 'professeur',
    student: 'étudiant',
    waiter: 'serveur',
    waitress: 'serveuse',
    driver: 'chauffeur',
    'taxi driver': 'chauffeur de taxi',
    pilot: 'pilote',
    passenger: 'passager',
    journalist: 'journaliste',
    photographer: 'photographe',
    lawyer: 'avocat',
    attorney: 'avocat',
    judge: 'juge',
    mayor: 'maire',
    secretary: 'secrétaire',
    receptionist: 'réceptionniste',
    servant: 'domestique',
    customer: 'client',
    tourist: 'touriste',
    fireman: 'pompier',
    firefighter: 'pompier',
    postman: 'facteur',
    mailman: 'facteur',
    actor: 'acteur',
    actress: 'actrice',
    drunk: 'ivrogne',
    drunkard: 'ivrogne',
};

/**
 * « Soldier #2 », « Guard 1 »: TMDB's number after a listed word, kept as
 * written.
 */
const ROLE_NUMBER = /\s+#?\d+$/u;

/** « François, father of Lili »: each comma, its spaces kept. */
const ROLE_COMMA = /(\s*,\s*)/u;

/** A name: capitalized words, « de »… between (« Lili des Bellons »). */
const NAME_WORD = String.raw`\p{Lu}[\p{L}\p{M}'’.-]*`;
const NAME_LINK = String.raw`(?:(?:de|des|du|la|le|van|von|der|di|da)\s+)?`;
const NAME = String.raw`${NAME_WORD}(?:\s+${NAME_LINK}${NAME_WORD}){0,3}`;

/**
 * « father of Lili »: a family word, then a name — never « Uncle of the
 * bride », whose « the bride » is no name.
 */
const ROLE_OF_NAME = new RegExp(
    String.raw`^([\p{L}-]+)\s+[Oo]f\s+(${NAME})$`,
    'u'
);

/** Capitalized words after « of » that are no one's name (« Son of God »). */
const NOT_A_NAME: ReadonlySet<string> = new Set([
    'god',
    'gods',
    'christ',
    'heaven',
    'hell',
    'mercy',
    'man',
    'men',
    'mankind',
    'darkness',
    'light',
    'death',
    'dragons',
    'earth',
]);

/** The French word, its first letter as the English one's. */
function withFirstCase(english: string, french: string): string {
    return /^\p{Lu}/u.test(english.trim())
        ? french.charAt(0).toUpperCase() + french.slice(1)
        : french;
}

/** A vowel sound at a name's start (« Antoine », « Yves », not « Yolande »). */
const ELIDES_DE = /^(?:[aeiouàâäéèêëîïôöùûüæœ]|y(?![aeiouàâäéèêëîïôöùûü]))/iu;

/** « de Lili », « d'Antoine »: French elides « de » before a vowel sound. */
function frenchOf(name: string): string {
    return ELIDES_DE.test(name) ? `d'${name}` : `de ${name}`;
}

/**
 * One phrase of a role, French-worded only when it is all listed: a listed
 * word (with TMDB's number), or « family word of Name ». Null: unchanged.
 */
function frenchRolePhrase(phrase: string, alone: boolean): string | null {
    const numbered = ROLE_NUMBER.exec(phrase);
    const words = numbered ? phrase.slice(0, numbered.index) : phrase;
    const key = wordKey(words);
    const french =
        (alone ? ownWord(FRENCH_ALONE_ROLE_WORDS, key) : undefined) ??
        ownWord(FRENCH_ROLE_KIN, key) ??
        ownWord(FRENCH_ROLE_WORDS, key);
    if (french) return withFirstCase(words, french) + (numbered?.[0] ?? '');
    const ofName = ROLE_OF_NAME.exec(phrase);
    const kin = ofName ? ownWord(FRENCH_ROLE_KIN, wordKey(ofName[1])) : null;
    if (!ofName || !kin || NOT_A_NAME.has(wordKey(ofName[2]))) return null;
    return `${withFirstCase(ofName[1], kin)} ${frenchOf(ofName[2])}`;
}

/**
 * A role's safe words in French: the whole role, or each phrase after a
 * comma (« Dominique, gardener » → « Dominique, jardinier »); the name before
 * the first comma is never touched.
 */
function frenchRoleWords(role: string): string {
    const pieces = role.split(ROLE_COMMA);
    if (pieces.length === 1) return frenchRolePhrase(role, true) ?? role;
    return pieces
        .map((piece, index) =>
            index > 0 && index % 2 === 0
                ? (frenchRolePhrase(piece, false) ?? piece)
                : piece
        )
        .join('');
}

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
        const french = note
            ? ownWord(FRENCH_ROLE_NOTES, wordKey(note[1]))
            : undefined;
        if (!note || !french) break;
        notes.unshift(`(${french})`);
        rest = rest.slice(0, note.index).trim();
    }
    const whole = ownWord(FRENCH_WHOLE_ROLES, wordKey(rest));
    let role = whole ?? frenchRoleWords(rest);
    if (whole === undefined) {
        // « Uncle Jules, gardener » → « Oncle Jules, jardinier »: the title
        // before the name, then the safe words after the comma.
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
