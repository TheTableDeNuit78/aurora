import { computed, signal } from '@angular/core';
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
    type ProviderSheetRead,
    resolveCardTitle,
    resolveCardTitleById,
} from '@iptvnator/shared/tmdb';
import type { TmdbMatchChoice } from './tmdb-match.service';
import {
    createBrowserUserDataStorage,
    type UserDataStorage,
} from '../user-data-storage';

const TITLE_KEY_PREFIX = 'iptvnator:tmdb-match:v1:title:';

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
        ? TITLE_KEY_PREFIX +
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

/** Moves by one at each choice saved, or taken back from a backup. */
const choicesSaved = signal(0);

/** Every title's choice, read in one go, and the titles already looked up. */
const titleChoices = computed(() => {
    choicesSaved();
    const byKey = new Map<string, TmdbMatchChoice>();
    try {
        const storage = createBrowserUserDataStorage();
        for (const key of storage.keys?.() ?? []) {
            if (!key.startsWith(TITLE_KEY_PREFIX)) continue;
            const choice = parseTmdbMatchChoice(storage.getItem(key));
            if (choice) byKey.set(key, choice);
        }
    } catch {
        /* Unavailable storage leaves automatic matching usable. */
    }
    return { byKey, byTitle: new Map<string, TmdbMatchChoice | null>() };
});

/**
 * DEFAUT-VITRINE-CHOIX-TMDB-F2: the choice kept for a title, for the home
 * page (its showcase, « Recommandations pour toi », « Cette semaine dans tes
 * séries »). Reactive: what reads it follows each choice as it is saved. The
 * storage is read once, then again at the next choice; as long as he chose
 * nothing by hand, no title is worked out.
 */
export function tmdbTitleChoice(
    mediaType: TmdbMediaType,
    title: string
): TmdbMatchChoice | null {
    const { byKey, byTitle } = titleChoices();
    if (byKey.size === 0) return null;
    const asked = `${mediaType}|${title}`;
    let choice = byTitle.get(asked);
    if (choice === undefined) {
        choice = byKey.get(tmdbMatchTitleKey(mediaType, title) ?? '') ?? null;
        byTitle.set(asked, choice);
    }
    return choice;
}

/**
 * DEFAUT-VITRINE-IMAGE-DE-L-ANCIEN-FILM-F7: the wide image kept in a title's
 * row, unless his choice turned down the match it comes from. A row keeps the
 * first one it was given and never another. A film's comes from its sheet
 * alone, so from the match he then put right. A series' mostly comes from its
 * provider's list (18,252 of Hugo's 25,790, 26 Dec 2026): « Données du
 * fournisseur » keeps it. « Choisir dans TMDB » asks for the chosen title's
 * own image, never the row's. Reactive, as `tmdbTitleChoice`.
 */
export function rowWideImage(
    mediaType: TmdbMediaType,
    title: string,
    url: string | null | undefined
): string | undefined {
    if (!url) return undefined;
    const mode = tmdbTitleChoice(mediaType, title)?.mode;
    const turnedDown =
        mode === 'manual' || (mode === 'provider' && mediaType === 'movie');
    return turnedDown ? undefined : url;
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
    choicesSaved.update((count) => count + 1);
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
 *
 * C204 c: a film's provider sheet (`sheet`), for the search only — a known
 * number is never searched, so never costs a sheet —, and asked only if the
 * search leaves namesakes tied (`resolveCardTitle`). A series has none.
 */
export async function askCardTitle(
    api: CardTitleApi,
    apiKey: string,
    candidate: TmdbCardTitleCandidate,
    read: (
        mediaType: TmdbMediaType,
        title: string
    ) => TmdbMatchChoice | null = readTmdbTitleChoice,
    sheet?: ProviderSheetRead
): Promise<CardTitleVerdict> {
    const mediaType = candidate.type === 'movie' ? 'movie' : 'tv';
    const choice = read(mediaType, candidate.title);
    if (choice?.mode === 'provider') {
        return { tmdbId: null, title: null, poster: null };
    }
    // C320 b: after the choice, a match written before its original title was
    // kept — asked once by its number, never searched again.
    const known = choice?.mode === 'manual' ? choice.tmdbId : candidate.tmdbId;
    if (typeof known === 'number') {
        return resolveCardTitleById(
            api,
            apiKey,
            CARD_TITLE_LANGUAGE,
            mediaType,
            known,
            candidate.title,
            choice?.mode === 'manual'
        );
    }
    return resolveCardTitle(
        api,
        apiKey,
        CARD_TITLE_LANGUAGE,
        mediaType,
        candidate.title,
        candidate.providerPoster,
        mediaType === 'movie' ? sheet : undefined
    );
}

/**
 * The titles a choice just saved renames: the sheet's own spelling, and every
 * other given (`named`) that keeps the same title and year. None for a name
 * with nothing left once folded.
 */
export function titlesFollowingChoice(
    saved: TmdbTitleChoiceSaved,
    named: Iterable<string>
): string[] {
    const key = tmdbMatchTitleKey(saved.mediaType, saved.title);
    if (!key) return [];
    const titles = new Set([saved.title]);
    for (const title of named) {
        if (tmdbMatchTitleKey(saved.mediaType, title) === key)
            titles.add(title);
    }
    return [...titles];
}

/**
 * The cards' verdicts for a choice just saved, so they follow at once, not at
 * their next pass: the sheet's own spelling, and every other the cards already
 * wear a name for (`named`) that keeps the same title and year
 * (`titlesFollowingChoice`). « Automatique » asks the automatic match again
 * with each title's provider poster (`providerPosters`, read as the pass reads
 * it — 3B-C204D-AUTO-AFFICHE-F1): namesakes only that poster parts take at
 * once the name the pass would give them. A title without one: none, as in
 * the pass.
 *
 * C204 c: and, before any poster, each film's provider sheet (`sheetOf`, the
 * pass's own reading): namesakes a sheet parts take the name the pass gives,
 * never one it would not. Asked only by « Automatique » on a tie — a choice by
 * hand or « Données du fournisseur » never searches (`askCardTitle`).
 */
export async function followTitleChoice(
    saved: TmdbTitleChoiceSaved,
    api: CardTitleApi,
    apiKey: string,
    named: Iterable<string>,
    providerPosters: ReadonlyMap<string, string> = new Map(),
    sheetOf?: (
        candidate: TmdbCardTitleCandidate
    ) => ProviderSheetRead | undefined
): Promise<TmdbCardTitleVerdict[]> {
    const type = saved.mediaType === 'movie' ? 'movie' : 'series';
    const verdicts: TmdbCardTitleVerdict[] = [];
    for (const title of titlesFollowingChoice(saved, named)) {
        const candidate: TmdbCardTitleCandidate = {
            title,
            type,
            providerPoster: providerPosters.get(title) ?? null,
        };
        const verdict = await askCardTitle(
            api,
            apiKey,
            candidate,
            () => saved.choice,
            sheetOf?.(candidate)
        );
        verdicts.push({
            title,
            type,
            tmdbId: verdict.tmdbId,
            name: verdict.title,
            poster: verdict.poster,
            ...originalOf(verdict),
        });
    }
    return verdicts;
}

/**
 * C320 b: the verdict's original title for the base, only when it has one;
 * none said, the base keeps the match's own (`setTmdbCardTitles`).
 */
export function originalOf(
    verdict: CardTitleVerdict
): Pick<TmdbCardTitleVerdict, 'original'> {
    return verdict.original ? { original: verdict.original } : {};
}
