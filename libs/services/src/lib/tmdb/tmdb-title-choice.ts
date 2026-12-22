import {
    CARD_TITLE_LANGUAGE,
    normalizeTitle,
    releaseTagYear,
    type TmdbCardTitleCandidate,
    type TmdbCardTitleVerdict,
    type TmdbMediaType,
} from '@iptvnator/shared/interfaces';
import {
    type CardTitleVerdict,
    resolveCardTitle,
    resolveCardTitleById,
} from '@iptvnator/shared/tmdb';
import type { TmdbMatchChoice } from './tmdb-match.service';
import {
    createBrowserUserDataStorage,
    type UserDataStorage,
} from '../user-data-storage';

/**
 * C204 d (C312 b; Hugo's words for d, C260 1: « son choix gardé, la carte et
 * la fiche suivent »; the old sheet's « toutes les copies de ce titre et de
 * cette année, sur tous tes serveurs », notes/ecrans-ancien/fiche-film.md:39-40):
 * a sheet's TMDB choice is kept for its title, not only for its item. The key
 * is the provider's list name folded as the matcher folds it (`normalizeTitle`:
 * the language group, the tags and the case aside) with its release tag's year
 * (`releaseTagYear`), so « FR - The Odyssey (2026) » and « The Odyssey [MULTI]
 * (2026) » on another source share one choice, while « Dune (1984) » never
 * takes the one of « Dune (2021) » (the old app's D467). A film's and a
 * series' never meet. Null for a name with nothing left once folded.
 */
export function tmdbMatchTitleKey(
    mediaType: TmdbMediaType,
    title: string | null | undefined
): string | null {
    const name = normalizeTitle(title);
    return name
        ? 'iptvnator:tmdb-match:v1:title:' +
              JSON.stringify([mediaType, name, releaseTagYear(title)])
        : null;
}

/** A stored choice, or null: none, or a value no choice writes. */
export function parseTmdbMatchChoice(
    stored: string | null
): TmdbMatchChoice | null {
    try {
        const raw: unknown = JSON.parse(stored ?? 'null');
        if (!raw || typeof raw !== 'object' || !('mode' in raw)) return null;
        if (raw.mode === 'provider') return { mode: 'provider' };
        if (
            raw.mode === 'manual' &&
            'tmdbId' in raw &&
            'title' in raw &&
            Number.isInteger(raw.tmdbId) &&
            Number(raw.tmdbId) > 0 &&
            typeof raw.title === 'string'
        ) {
            return {
                mode: 'manual',
                tmdbId: Number(raw.tmdbId),
                title: raw.title,
            };
        }
    } catch {
        /* Invalid JSON leaves automatic matching usable. */
    }
    return null;
}

/**
 * The choice kept for every copy of a title, or null — read by the cards'
 * pass without the sheets' `TmdbMatchService`, kept off the app's start.
 */
export function readTmdbTitleChoice(
    mediaType: TmdbMediaType,
    title: string,
    storage: Pick<UserDataStorage, 'getItem'> = createBrowserUserDataStorage()
): TmdbMatchChoice | null {
    const key = tmdbMatchTitleKey(mediaType, title);
    try {
        return key ? parseTmdbMatchChoice(storage.getItem(key)) : null;
    } catch {
        /* Unavailable storage leaves automatic matching usable. */
        return null;
    }
}

/** A choice just saved for a title, as the cards hear it. */
export interface TmdbTitleChoiceSaved {
    readonly mediaType: TmdbMediaType;
    /** The list name the sheet gave: one copy's exact spelling. */
    readonly title: string;
    /** Null: back to the automatic match. */
    readonly choice: TmdbMatchChoice | null;
}

type TitleChoiceListener = (saved: TmdbTitleChoiceSaved) => void;
let listener: TitleChoiceListener | null = null;

/** The cards' pass hears each choice saved; the call returned stops it. */
export function onTmdbTitleChoice(next: TitleChoiceListener): () => void {
    listener = next;
    return () => {
        if (listener === next) listener = null;
    };
}

/** Told by `TmdbMatchService.save`, once the choice is stored. */
export function tellTmdbTitleChoice(saved: TmdbTitleChoiceSaved): void {
    listener?.(saved);
}

type CardTitleApi = Parameters<typeof resolveCardTitle>[0] &
    Parameters<typeof resolveCardTitleById>[0];

/**
 * A card's verdict: its title's choice first — « Choisir dans TMDB », the
 * chosen number's French name and poster; « Données du fournisseur », no TMDB
 * name nor poster —, the automatic match otherwise. The pass asks it before
 * every search, so neither the 30 days after which a match is asked again nor
 * « Vider le cache TMDB » brings the automatic match back over a choice.
 */
export async function askCardTitle(
    api: CardTitleApi,
    apiKey: string,
    candidate: TmdbCardTitleCandidate,
    read: (
        mediaType: TmdbMediaType,
        title: string
    ) => TmdbMatchChoice | null = readTmdbTitleChoice
): Promise<CardTitleVerdict> {
    const mediaType = candidate.type === 'movie' ? 'movie' : 'tv';
    const choice = read(mediaType, candidate.title);
    if (choice?.mode === 'provider') {
        return { tmdbId: null, title: null, poster: null };
    }
    if (choice?.mode === 'manual') {
        return resolveCardTitleById(
            api,
            apiKey,
            CARD_TITLE_LANGUAGE,
            mediaType,
            choice.tmdbId,
            candidate.title
        );
    }
    return resolveCardTitle(
        api,
        apiKey,
        CARD_TITLE_LANGUAGE,
        mediaType,
        candidate.title,
        candidate.providerPoster
    );
}

/**
 * The cards' verdicts for a choice just saved, so they follow at once, not at
 * their next pass: the sheet's own spelling, and every other the cards already
 * wear a name for (`named`) that keeps the same title and year. « Automatique »
 * asks the automatic match again, without the provider's poster (the pass's
 * own reading): namesakes only that poster parts stay on the provider's name
 * until the pass asks them again.
 */
export async function followTitleChoice(
    saved: TmdbTitleChoiceSaved,
    api: CardTitleApi,
    apiKey: string,
    named: Iterable<string>
): Promise<TmdbCardTitleVerdict[]> {
    const key = tmdbMatchTitleKey(saved.mediaType, saved.title);
    if (!key) return [];
    const type = saved.mediaType === 'movie' ? 'movie' : 'series';
    const titles = new Set([saved.title]);
    for (const title of named) {
        if (tmdbMatchTitleKey(saved.mediaType, title) === key)
            titles.add(title);
    }
    const verdicts: TmdbCardTitleVerdict[] = [];
    for (const title of titles) {
        const verdict = await askCardTitle(
            api,
            apiKey,
            { title, type },
            () => saved.choice
        );
        verdicts.push({
            title,
            type,
            tmdbId: verdict.tmdbId,
            name: verdict.title,
            poster: verdict.poster,
        });
    }
    return verdicts;
}
