import { placeInLanguage } from '@iptvnator/portal/shared/util';
import type { ActorProfile } from '@iptvnator/services';

type ActorCareer = ActorProfile['career'];

/**
 * One text of the sheet: a translation key and its values, or `text`
 * shown as TMDB wrote it (a birthplace).
 */
export interface ActorViewText {
    key: string | null;
    params?: Record<string, string | number>;
    text?: string;
    /** Drawn in its own colour: « vu » in green. */
    tone?: 'watched';
}

const TMDB_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseTmdbDate(
    value: string | null
): { year: number; month: number; day: number } | null {
    const match = value ? TMDB_DATE.exec(value) : null;
    if (!match) {
        return null;
    }
    const [year, month, day] = match.slice(1).map(Number);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31
        ? { year, month, day }
        : null;
}

/**
 * « 12 mars 1979 » in the UI language. TMDB's `YYYY-MM-DD` is a calendar
 * day, so it is read and written in UTC: no time zone moves it by a day.
 */
export function formatActorDate(
    value: string | null,
    locale: string
): string | null {
    const date = parseTmdbDate(value);
    if (!date) {
        return null;
    }
    const options: Intl.DateTimeFormatOptions = {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
    };
    const utc = new Date(Date.UTC(date.year, date.month - 1, date.day));
    try {
        return new Intl.DateTimeFormat(locale, options).format(utc);
    } catch {
        return new Intl.DateTimeFormat('en', options).format(utc);
    }
}

/** Age in whole years on `deathday`, or on `today` while alive. */
export function actorAge(
    birthday: string | null,
    deathday: string | null,
    today: Date
): number | null {
    const born = parseTmdbDate(birthday);
    if (!born) {
        return null;
    }
    const end = parseTmdbDate(deathday) ?? {
        year: today.getFullYear(),
        month: today.getMonth() + 1,
        day: today.getDate(),
    };
    const birthdayPassed =
        end.month > born.month ||
        (end.month === born.month && end.day >= born.day);
    const age = end.year - born.year - (birthdayPassed ? 0 : 1);
    return age >= 0 ? age : null;
}

/** « Devant la caméra depuis 2004 · 46 rôles · 2 réalisations ». */
export function careerTexts(career: ActorCareer | undefined): ActorViewText[] {
    if (!career) {
        return [];
    }
    const texts: ActorViewText[] = [];
    if (career.since !== null) {
        texts.push({
            key: 'XTREAM.ACTOR_SINCE',
            params: { year: career.since },
        });
    }
    if (career.roles > 0) {
        texts.push(
            career.roles === 1
                ? { key: 'XTREAM.ACTOR_ROLES_ONE' }
                : { key: 'XTREAM.ACTOR_ROLES', params: { count: career.roles } }
        );
    }
    if (career.directed > 0) {
        texts.push(
            career.directed === 1
                ? { key: 'XTREAM.ACTOR_DIRECTED_ONE' }
                : {
                      key: 'XTREAM.ACTOR_DIRECTED',
                      params: { count: career.directed },
                  }
        );
    }
    return texts;
}

/** The mock-up's pills over a row: « Tout · 48 », « Films · 41 », « Séries · 7 ». */
export type ActorKindFilter = 'all' | 'movie' | 'tv';

/** The fields of a credit the filmography sorts, counts and words. */
export interface ActorFilmographyEntry {
    mediaType: 'movie' | 'tv';
    year: number | null;
    popularity?: number;
    character?: string | null;
    crewJob?: 'Director' | 'Creator' | null;
    available: boolean;
}

/**
 * fiche-acteur.html, frame 2: the most popular on TMDB first, then the
 * newest; a credit TMDB gives no popularity goes after the others, and equal
 * ones keep their order. The page no longer says so (Hugo, #3068).
 */
export function sortByFame<
    T extends Pick<ActorFilmographyEntry, 'popularity' | 'year'>,
>(items: readonly T[]): T[] {
    const fame = (item: T) =>
        typeof item.popularity === 'number' && Number.isFinite(item.popularity)
            ? item.popularity
            : -1;
    return items
        .map((item, index) => ({ item, index }))
        .sort(
            (a, b) =>
                fame(b.item) - fame(a.item) ||
                (b.item.year ?? -1) - (a.item.year ?? -1) ||
                a.index - b.index
        )
        .map(({ item }) => item);
}

/** What each pill holds, and how many titles the IPTV has. */
export function filmographyCounts(items: readonly ActorFilmographyEntry[]): {
    all: number;
    movie: number;
    tv: number;
    inIptv: number;
} {
    let movie = 0;
    let inIptv = 0;
    for (const item of items) {
        if (item.mediaType === 'movie') movie++;
        if (item.available) inIptv++;
    }
    return { all: items.length, movie, tv: items.length - movie, inIptv };
}

/** Nothing of that kind: the row shows no pill, and all it has. */
export function filterByKind<
    T extends Pick<ActorFilmographyEntry, 'mediaType'>,
>(items: readonly T[], kind: ActorKindFilter): T[] {
    const kept = items.filter((item) => item.mediaType === kind);
    return kept.length > 0 ? kept : [...items];
}

/**
 * Where the viewer is with a title the account has (A4, the mock-up's
 * cards), read from the account's playback positions, its catalog and the
 * downloads. No number is ever shown of it (Hugo, 20 Nov 2026 at 04:11).
 */
export interface ActorTitleState {
    /** How far a started title is, 0–100: only drawn as a bar. */
    progress?: number;
    watched?: boolean;
    /** Added by the provider in the last two weeks (`isNewTitle`). */
    isNew?: boolean;
    onDisk?: boolean;
    /** When a film started was last played (ms), for « Reprendre ». */
    playedAt?: number;
}

/**
 * « ▶ Reprendre « X » » in the head (A2b): the film the IPTV has, started
 * and not finished, played most recently.
 */
export function resumeTitle<
    T extends ActorTitleState & {
        available: boolean;
        mediaType: ActorFilmographyEntry['mediaType'];
    },
>(items: readonly T[]): T | null {
    let latest: T | null = null;
    for (const item of items) {
        const playedAt = item.playedAt;
        if (
            !item.available ||
            item.mediaType !== 'movie' ||
            cardProgress(item) === null ||
            typeof playedAt !== 'number' ||
            !Number.isFinite(playedAt)
        ) {
            continue;
        }
        if (!latest || playedAt > (latest.playedAt as number)) {
            latest = item;
        }
    }
    return latest;
}

/**
 * The poster's top-left mark (`.badge.venu`, `.badge.disque`,
 * `.badge.nouveau`).
 */
export type ActorCardBadge = 'origin' | 'disk' | 'new';

/**
 * « D'où tu viens » first, then « Sur le disque », then « Nouveau »; a
 * title already played is not new any more, as on the Films grid.
 */
export function cardBadge(
    item: ActorTitleState,
    isOrigin = false
): ActorCardBadge | null {
    if (isOrigin) {
        return 'origin';
    }
    if (item.onDisk) {
        return 'disk';
    }
    const played = item.watched || (item.progress ?? 0) > 0;
    return item.isNew && !played ? 'new' : null;
}

/** The bar under the poster (`.barre`): a title started, not finished. */
export function cardProgress(item: ActorTitleState): number | null {
    const progress = item.progress;
    if (
        item.watched ||
        typeof progress !== 'number' ||
        !Number.isFinite(progress) ||
        progress <= 0
    ) {
        return null;
    }
    return Math.min(progress, 100);
}

/**
 * The card's grey line: « Série · 2022 · Léger », « 2021 · Inès Garnier »,
 * « 2024 · vu · Marthe Kessler ».
 */
export function cardSubline(
    item: ActorFilmographyEntry & Pick<ActorTitleState, 'watched'>
): ActorViewText[] {
    const parts: ActorViewText[] = [];
    if (item.mediaType === 'tv') {
        parts.push({ key: 'XTREAM.ACTOR_KIND_SERIES' });
    }
    if (item.year !== null) {
        parts.push({ key: null, text: String(item.year) });
    }
    if (item.watched) {
        parts.push({ key: 'XTREAM.ACTOR_WATCHED', tone: 'watched' });
    }
    const character = item.character?.trim();
    if (character) {
        parts.push({ key: null, text: character });
    } else if (item.crewJob) {
        // « Réalisation » as the validated mock-up (fiche-acteur.html:196).
        parts.push({
            key:
                item.crewJob === 'Creator'
                    ? 'XTREAM.CREW_JOB_CREATOR'
                    : 'XTREAM.ACTOR_CREDIT_DIRECTOR',
        });
    }
    return parts;
}

/** The pills under the name: birth (or death), age, birthplace. */
export function factTexts(
    person: ActorProfile,
    locale: string,
    today: Date
): ActorViewText[] {
    const texts: ActorViewText[] = [];
    const born = formatActorDate(person.birthday, locale);
    if (born) {
        texts.push({ key: 'XTREAM.ACTOR_BORN_ON', params: { date: born } });
    }
    const died = formatActorDate(person.deathday, locale);
    if (died) {
        texts.push({ key: 'XTREAM.ACTOR_DIED_ON', params: { date: died } });
    }
    const age = actorAge(person.birthday, person.deathday, today);
    if (age !== null) {
        texts.push({ key: 'XTREAM.ACTOR_AGE', params: { age } });
    }
    // TMDB writes the place in English: its country follows the UI (#28).
    const place = placeInLanguage(person.placeOfBirth, locale);
    if (place) {
        texts.push({ key: null, text: place });
    }
    return texts;
}

/**
 * The title whose sheet opened the actor page (A5, fiche-acteur.html,
 * frame 1): its kind and TMDB id. It travels in the page's address
 * (`?from=movie-550`), so a reload keeps it.
 */
export interface ActorOrigin {
    mediaType: 'movie' | 'tv';
    tmdbId: number;
}

/** The query parameter that carries the origin. */
export const ACTOR_ORIGIN_PARAM = 'from';

const ACTOR_ORIGIN = /^(movie|tv)-([1-9]\d*)$/;

/** « movie-550 », or null without a usable TMDB id. */
export function actorOriginParam(
    mediaType: ActorOrigin['mediaType'],
    tmdbId: unknown
): string | null {
    const id = Number(tmdbId);
    return Number.isSafeInteger(id) && id > 0 ? `${mediaType}-${id}` : null;
}

export function parseActorOrigin(value: unknown): ActorOrigin | null {
    const match = typeof value === 'string' ? ACTOR_ORIGIN.exec(value) : null;
    const tmdbId = match ? Number(match[2]) : NaN;
    return match && Number.isSafeInteger(tmdbId)
        ? { mediaType: match[1] as ActorOrigin['mediaType'], tmdbId }
        : null;
}

/** Whether a credit is the origin's title: the same kind, the same id. */
export function isActorOrigin(
    item: { mediaType: ActorOrigin['mediaType']; tmdbId: number },
    origin: ActorOrigin | null
): boolean {
    return (
        origin !== null &&
        item.mediaType === origin.mediaType &&
        item.tmdbId === origin.tmdbId
    );
}

/**
 * The way back (`.i1-retour`): « Distribution de Les Nuits de Corail ·
 * rôle : Marthe Kessler · 2e nom de l'affiche »; a title only directed is
 * the crew's, with neither role nor place on the poster. Before a vowel
 * the lead is its elided form — « Équipe d'Allen », not « Équipe de
 * Allen » (seen in the exe on 20 Nov 2026) —, which a language without
 * elision translates as the plain one.
 */
export interface ActorOriginLine {
    lead:
        | 'XTREAM.ACTOR_FROM_CAST'
        | 'XTREAM.ACTOR_FROM_CAST_ELIDED'
        | 'XTREAM.ACTOR_FROM_CREW'
        | 'XTREAM.ACTOR_FROM_CREW_ELIDED';
    title: string;
    role: string | null;
    billing: {
        key: 'XTREAM.ACTOR_FROM_BILLED' | 'XTREAM.ACTOR_FROM_BILLED_FIRST';
        params: { n: number };
    } | null;
}

export function originLine(item: {
    title: string;
    character: string | null;
    crewJob: 'Director' | 'Creator' | null;
    billing?: number;
}): ActorOriginLine {
    const acting = item.crewJob === null;
    const billing =
        acting && Number.isInteger(item.billing) && (item.billing ?? 0) > 0
            ? (item.billing as number)
            : null;
    const elided = startsWithVowelSound(item.title);
    return {
        lead: acting
            ? elided
                ? 'XTREAM.ACTOR_FROM_CAST_ELIDED'
                : 'XTREAM.ACTOR_FROM_CAST'
            : elided
              ? 'XTREAM.ACTOR_FROM_CREW_ELIDED'
              : 'XTREAM.ACTOR_FROM_CREW',
        title: item.title,
        role: acting ? item.character?.trim() || null : null,
        billing:
            billing === null
                ? null
                : {
                      key:
                          billing === 1
                              ? 'XTREAM.ACTOR_FROM_BILLED_FIRST'
                              : 'XTREAM.ACTOR_FROM_BILLED',
                      params: { n: billing },
                  },
    };
}

const VOWEL = 'aeiouàâäéèêëîïôöùûüœæ';
/** A vowel; or a Y before a consonant (« Yves », not « Yasmina »). */
const VOWEL_SOUND_START = new RegExp(`^(?:[${VOWEL}]|y[^${VOWEL}])`, 'iu');

/**
 * Whether French elides « de » before this title. Opening quotes and
 * spaces are skipped (« d'« Ordet » »); an h keeps « de » (« de Harry et
 * Sally »), as a digit, a bracket or an apostrophe (« 'Allo 'Allo ») does.
 */
export function startsWithVowelSound(title: string): boolean {
    return VOWEL_SOUND_START.test(title.replace(/^[\s«"“]+/u, ''));
}

/**
 * The translated lead of the way back, ready to sit before the bold
 * title: a space after it, none after an apostrophe (« Équipe d'Allen »).
 */
export function leadBeforeTitle(lead: string): string {
    // No `trimEnd`: the app's build targets a library without it (TS2550).
    const trimmed = lead.replace(/\s+$/u, '');
    return /['’]$/u.test(trimmed) ? trimmed : `${trimmed} `;
}
