import { tmdbBackdropUrl, tmdbPosterUrl, tmdbProfileUrl } from './tmdb-config';
import {
    extractYear,
    type TmdbEnrichedCastMember,
} from '@iptvnator/shared/interfaces';
import { TmdbPersonCredit, TmdbPersonDetails } from './tmdb.types';

/**
 * View-friendly projection of a TMDB person + combined filmography, shared
 * by the portal actor pages.
 */

/**
 * The actor sheet's « Devant la caméra depuis 2004 · 46 rôles ·
 * 2 réalisations », counted on every usable credit — not on the capped
 * filmography list.
 */
export interface ActorCareer {
    /** Year of the earliest dated acting credit */
    since: number | null;
    /** Distinct acting credits, movies and shows */
    roles: number;
    /** Distinct titles directed */
    directed: number;
}

export interface ActorProfile {
    tmdbId: number;
    name: string;
    /** TMDB's text, its paragraphs kept (one blank line between them). */
    biography: string;
    /**
     * The biography's language, only when it is not the one asked: TMDB had
     * none in the app's language, and English stands in (`lang` on the text).
     */
    biographyLanguage?: string;
    birthday: string | null;
    deathday: string | null;
    placeOfBirth: string | null;
    photoUrl: string | null;
    career: ActorCareer;
}

export type ActorCrewJob = 'Director' | 'Creator';

export interface ActorFilmographyCredit {
    tmdbId: number;
    mediaType: 'movie' | 'tv';
    title: string;
    originalTitle?: string;
    year: number | null;
    posterUrl: string | null;
    /** Character name for acting credits, null for crew-only credits */
    character: string | null;
    /**
     * Crew role for directing-only credits — kept separate from
     * `character` so the UI can render it through translated labels
     * instead of TMDB's raw English job string.
     */
    crewJob: ActorCrewJob | null;
    /** TMDB's popularity, when it gives a number: « les plus connus d'abord » */
    popularity?: number;
    /**
     * Place on the poster, from 1 (TMDB's cast `order` + 1), for an acting
     * credit: « 2e nom de l'affiche » on the way back to that title.
     */
    billing?: number;
    /** The title's backdrop: the sheet the viewer came from, behind the page. */
    backdropUrl?: string;
}

/** One TMDB request per creator: the first two are enough for a row. */
const MAX_CREATORS = 2;

export interface TmdbCreator {
    readonly id: number;
    readonly name: string;
}

/** The first two creators TMDB names with a person id, each once. */
export function pickCreators(
    members: readonly TmdbEnrichedCastMember[] | null | undefined
): TmdbCreator[] {
    const creators: TmdbCreator[] = [];
    for (const member of members ?? []) {
        const id = Number(member?.tmdbPersonId);
        const name = member?.name?.trim();
        if (
            !Number.isInteger(id) ||
            id <= 0 ||
            !name ||
            creators.some((creator) => creator.id === id)
        ) {
            continue;
        }
        creators.push({ id, name });
        if (creators.length === MAX_CREATORS) break;
    }
    return creators;
}

/** What /person combined_credits also gives each credit (A5). */
type PersonCreditPlace = TmdbPersonCredit & {
    order?: number;
    backdrop_path?: string | null;
};

const MAX_FILMOGRAPHY_CREDITS = 80;
/** Crew jobs worth showing on the person page (directors, TV creators) */
const FILMOGRAPHY_CREW_JOBS = new Set<string>([
    'Director',
    'Creator',
] satisfies ActorCrewJob[]);

/** `media:id` of a credit the filmography can show, null otherwise. */
function creditKey(credit: TmdbPersonCredit): string | null {
    const mediaType =
        credit.media_type === 'movie' || credit.media_type === 'tv'
            ? credit.media_type
            : null;
    const title = (credit.title ?? credit.name ?? '').trim();
    if (
        !mediaType ||
        !title ||
        !Number.isInteger(credit.id) ||
        credit.id <= 0
    ) {
        return null;
    }
    return `${mediaType}:${credit.id}`;
}

export function mapPersonCareer(person: TmdbPersonDetails): ActorCareer {
    const roles = new Map<string, number | null>();
    for (const credit of person.combined_credits?.cast ?? []) {
        const key = creditKey(credit);
        if (key && (roles.get(key) ?? null) === null) {
            roles.set(
                key,
                extractYear(credit.release_date ?? credit.first_air_date)
            );
        }
    }
    const directed = new Set<string>();
    for (const credit of person.combined_credits?.crew ?? []) {
        const key = credit.job === 'Director' ? creditKey(credit) : null;
        if (key) {
            directed.add(key);
        }
    }
    const years = [...roles.values()].filter(
        (year): year is number => year !== null
    );
    return {
        since: years.length ? Math.min(...years) : null,
        roles: roles.size,
        directed: directed.size,
    };
}

/**
 * A person as the client keeps it. When TMDB has no biography in the app's
 * language, the client asks for the English one and notes here what it
 * found: that language, or '' when English had none either (the cache then
 * does not ask again). Absent: nothing was asked beyond the app's language.
 */
export type TmdbPersonWithBiography = TmdbPersonDetails & {
    aurora_biography_language?: string;
};

/**
 * TMDB's biography with its paragraphs kept and its stray spacing gone:
 * Windows line ends, spaces before a line end, more than one blank line
 * between two paragraphs, blank lines around the text.
 */
function tidyBiography(text: string | undefined): string {
    return (text ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

export function mapPersonProfile(
    person: TmdbPersonWithBiography
): ActorProfile {
    const biographyLanguage = person.aurora_biography_language;
    return {
        tmdbId: person.id,
        name: person.name ?? '',
        biography: tidyBiography(person.biography),
        ...(biographyLanguage ? { biographyLanguage } : {}),
        birthday: person.birthday ?? null,
        deathday: person.deathday ?? null,
        placeOfBirth: person.place_of_birth ?? null,
        photoUrl: tmdbProfileUrl(person.profile_path),
        career: mapPersonCareer(person),
    };
}

/**
 * Deduplicated acting + directing credits in one merged list, newest
 * first (undated entries last), capped at {@link MAX_FILMOGRAPHY_CREDITS}.
 * Acting credits win the dedup so "Actor — Character" survives when a
 * person both starred in and directed the same title; directing-only
 * titles carry the crew role in `crewJob` for translated rendering.
 */
export function mapPersonFilmography(
    person: TmdbPersonDetails,
    limit = MAX_FILMOGRAPHY_CREDITS
): ActorFilmographyCredit[] {
    const seen = new Set<string>();
    const credits: ActorFilmographyCredit[] = [];

    const castCredits = (person.combined_credits?.cast ?? []).map((credit) => ({
        credit,
        crewJob: null as ActorCrewJob | null,
    }));
    const crewCredits = (person.combined_credits?.crew ?? [])
        .filter((credit) => credit.job && FILMOGRAPHY_CREW_JOBS.has(credit.job))
        .map((credit) => ({ credit, crewJob: credit.job as ActorCrewJob }));

    for (const { credit, crewJob } of [...castCredits, ...crewCredits]) {
        const key = creditKey(credit);
        if (!key || seen.has(key)) {
            continue;
        }
        seen.add(key);
        const place = credit as PersonCreditPlace;
        const backdropUrl = tmdbBackdropUrl(place.backdrop_path);

        credits.push({
            tmdbId: credit.id,
            mediaType: credit.media_type as 'movie' | 'tv',
            title: (credit.title ?? credit.name ?? '').trim(),
            ...(credit.original_title || credit.original_name
                ? {
                      originalTitle:
                          credit.original_title || credit.original_name,
                  }
                : {}),
            year: extractYear(credit.release_date ?? credit.first_air_date),
            posterUrl: tmdbPosterUrl(credit.poster_path),
            character: credit.character?.trim() || null,
            crewJob,
            ...(typeof credit.popularity === 'number' &&
            Number.isFinite(credit.popularity)
                ? { popularity: credit.popularity }
                : {}),
            ...(crewJob === null &&
            Number.isInteger(place.order) &&
            (place.order as number) >= 0
                ? { billing: (place.order as number) + 1 }
                : {}),
            ...(backdropUrl ? { backdropUrl } : {}),
        });
    }

    return credits
        .sort((a, b) => (b.year ?? -1) - (a.year ?? -1))
        .slice(0, limit);
}
