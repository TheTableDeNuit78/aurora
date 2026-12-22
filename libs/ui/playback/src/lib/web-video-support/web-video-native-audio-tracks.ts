import { languageDisplayNames } from '@iptvnator/shared/interfaces';
import type { PlayerTrack } from '../player-controls/player-controls.model';
import {
    frenchVersionLabels,
    saysOnlyItsVersion,
    withoutFrenchName,
} from './french-audio-versions';
import { cleanTrackTitle } from './web-video-track-title';

const NATIVE_AUDIO_TRACK_EVENTS = [
    'addtrack',
    'removetrack',
    'change',
] as const;

/** The part of an HTML `AudioTrack` this class reads and switches. */
export interface NativeAudioTrackLike {
    enabled: boolean;
    readonly language?: string;
    readonly label?: string;
}

/**
 * `HTMLMediaElement.audioTracks`. Chromium exposes it with the Blink
 * `AudioVideoTracks` feature, as Aurora's Electron does; the web build has
 * none, and jsdom an always-empty array without events.
 */
interface NativeAudioTrackListLike {
    readonly length: number;
    readonly [index: number]: NativeAudioTrackLike | undefined;
    addEventListener?(type: string, listener: EventListener): void;
    removeEventListener?(type: string, listener: EventListener): void;
}

interface NativeAudioTrackEntry {
    index: number;
    track: NativeAudioTrackLike;
}

/**
 * The track picked through `setAudioTrack`. A jump in a relayed film
 * reloads the element, whose new list starts on its first track again: the
 * pick is applied once to each new track object found at its place.
 */
interface AudioTrackChoice {
    index: number;
    language: string;
    appliedTo: NativeAudioTrackLike | null;
}

type LanguageNamer = (code: string) => string | undefined;

/** Tags that name no language: undetermined, multiple, none, uncoded. */
const NO_LANGUAGE = new Set(['und', 'mul', 'zxx', 'mis']);

/** ISO 639-2 codes (bibliographic and terminology) to their 639-1 code. */
const ISO_639_2_TO_1: Readonly<Record<string, string>> = {
    alb: 'sq',
    ara: 'ar',
    arm: 'hy',
    baq: 'eu',
    ben: 'bn',
    bul: 'bg',
    bur: 'my',
    cat: 'ca',
    ces: 'cs',
    chi: 'zh',
    cym: 'cy',
    cze: 'cs',
    dan: 'da',
    deu: 'de',
    dut: 'nl',
    ell: 'el',
    eng: 'en',
    est: 'et',
    eus: 'eu',
    fas: 'fa',
    fin: 'fi',
    fra: 'fr',
    fre: 'fr',
    geo: 'ka',
    ger: 'de',
    glg: 'gl',
    gre: 'el',
    heb: 'he',
    hin: 'hi',
    hrv: 'hr',
    hun: 'hu',
    hye: 'hy',
    ice: 'is',
    ind: 'id',
    isl: 'is',
    ita: 'it',
    jpn: 'ja',
    kat: 'ka',
    kor: 'ko',
    lav: 'lv',
    lit: 'lt',
    mac: 'mk',
    may: 'ms',
    mkd: 'mk',
    msa: 'ms',
    mya: 'my',
    nld: 'nl',
    nno: 'nn',
    nob: 'nb',
    nor: 'no',
    per: 'fa',
    pol: 'pl',
    por: 'pt',
    ron: 'ro',
    rum: 'ro',
    rus: 'ru',
    slk: 'sk',
    slo: 'sk',
    slv: 'sl',
    spa: 'es',
    sqi: 'sq',
    srp: 'sr',
    swe: 'sv',
    tam: 'ta',
    tel: 'te',
    tha: 'th',
    tur: 'tr',
    ukr: 'uk',
    urd: 'ur',
    vie: 'vi',
    wel: 'cy',
    zho: 'zh',
};

/**
 * Labels that name no track: the handler names muxers write into every MP4
 * track (ffmpeg's « SoundHandler », « GPAC ISO Audio Handler »…) and the
 * numbered placeholders (« Audio 2 », « Track 1 »).
 */
const GENERIC_LABEL =
    /handler?$|^core media audio$|^(?:audio|sound|track|piste|son)(?: ?(?:track|piste))? ?\d*$/i;

/** One `Intl.DisplayNames` per interface language, built once. */
const namers = new Map<string, LanguageNamer | null>();

function namerFor(locale: string): LanguageNamer | null {
    let namer = namers.get(locale);
    if (namer === undefined) {
        namer = languageDisplayNames(locale);
        namers.set(locale, namer);
    }
    return namer;
}

/** `fre`, `FR_ca`, `ger` → `fr`, `fr-CA`, `de`; `''` for no language. */
export function languageTag(raw: string): string {
    const parts = raw.trim().replace(/_/g, '-').split('-');
    const base = (parts[0] ?? '').toLowerCase();
    if (
        !/^[a-z]{2,3}$/.test(base) ||
        NO_LANGUAGE.has(base) ||
        /^q[a-t][a-z]$/.test(base)
    ) {
        return '';
    }
    const code = ISO_639_2_TO_1[base] ?? base;
    const region = parts[1] ?? '';
    return /^(?:[a-z]{2}|\d{3})$/i.test(region)
        ? `${code}-${region.toUpperCase()}`
        : code;
}

function capitalize(text: string, locale: string): string {
    let first = text.charAt(0);
    try {
        first = first.toLocaleUpperCase(locale);
    } catch {
        first = first.toUpperCase();
    }
    return first + text.slice(1);
}

/** « français » → « Français »: the language in the interface's words. */
export function languageName(tag: string, locale: string): string {
    const nameOf = namerFor(locale);
    const base = tag.split('-')[0] ?? '';
    const name = nameOf?.(tag) ?? (base !== tag ? nameOf?.(base) : undefined);
    return name && name.toLowerCase() !== tag.toLowerCase()
        ? capitalize(name, locale)
        : '';
}

/** The languages releases name their tracks in (« Inglés », « Englisch »). */
const TITLE_LOCALES = ['en', 'fr', 'es', 'de', 'it', 'pt'] as const;

/**
 * Every name a title may give its track's language, for `cleanTrackTitle`
 * to take out: its code (« fre », « fr »), its name in the interface's
 * words, in its own and in the usual languages of releases (« French »,
 * « Inglés »). None without a language.
 */
export function trackLanguageNames(
    raw: string,
    tag: string,
    locale: string
): string[] {
    if (!tag) return [];
    const base = tag.split('-')[0] ?? '';
    const names = new Set([raw.trim(), tag, base]);
    for (const words of new Set([locale, base, ...TITLE_LOCALES])) {
        const nameOf = namerFor(words);
        for (const code of [tag, base]) {
            const name = nameOf?.(code);
            if (name) {
                names.add(name);
            }
        }
    }
    return [...names];
}

/** What naming an audio track reads: its title and its language tag. */
export type AudioTrackFacts = Pick<NativeAudioTrackLike, 'label' | 'language'>;

/**
 * The track's own title, without its format nor its language's names
 * (« English - AAC LC 2.0 @ 128 kb/s » → « »); `''` for a handler's name.
 */
function ownLabel(
    track: AudioTrackFacts,
    raw: string,
    tag: string,
    locale: string
): string {
    const label = cleanTrackTitle(
        track.label ?? '',
        trackLanguageNames(raw, tag, locale)
    );
    return GENERIC_LABEL.test(label) ? '' : label;
}

/** What naming one track reads, once per menu. */
interface TrackNaming {
    raw: string;
    tag: string;
    own: string;
}

function readTrack(track: AudioTrackFacts, locale: string): TrackNaming {
    const raw = track.language ?? '';
    const tag = languageTag(raw);
    return { raw, tag, own: ownLabel(track, raw, tag, locale) };
}

/**
 * The menu line of a track: its language in clear (« Anglais »), its
 * version for a French one (« VFF », « VFQ », C313), with its own title when
 * it has a real one (« Anglais · Commentaires »).
 */
function baseLabel(
    { raw, tag, own: title }: TrackNaming,
    version: string | null,
    index: number,
    locale: string,
    fallback?: (position: number) => string
): string {
    const name = version ?? (tag ? languageName(tag, locale) : '');
    const own = !version
        ? title
        : saysOnlyItsVersion(title)
          ? ''
          : withoutFrenchName(title);
    if (name && own) {
        return own.toLowerCase().includes(name.toLowerCase())
            ? own
            : `${name} · ${own}`;
    }
    return (
        name ||
        own ||
        (tag ? raw.trim() : '') ||
        fallback?.(index + 1) ||
        `Audio ${index + 1}`
    );
}

/**
 * The menu lines of a list of audio tracks, in its order — the one rule of
 * every audio menu: each language in clear, French by its version (« VFF »,
 * « VFQ », « VF (autre) » — `frenchVersionLabels`), a real title kept, a
 * handler name or a bare placeholder dropped, namesakes numbered so each line
 * can be told apart (« Anglais », « Anglais 2 »). `fallback` names a track
 * with neither language nor title (1-based; absent: « Audio N »).
 */
export function nameAudioTracks(
    tracks: readonly AudioTrackFacts[],
    locale: string,
    fallback?: (position: number) => string
): string[] {
    const read = tracks.map((track) => readTrack(track, locale));
    const versions = frenchVersionLabels(
        read.map(({ tag, own }) => ({
            tag,
            title: own,
            titled: !!own && !saysOnlyItsVersion(own),
        }))
    );
    const counts = new Map<string, number>();
    return read.map((naming, index) => {
        const base = baseLabel(
            naming,
            versions[index] ?? null,
            index,
            locale,
            fallback
        );
        const count = (counts.get(base) ?? 0) + 1;
        counts.set(base, count);
        return count > 1 ? `${base} ${count}` : base;
    });
}

/**
 * The interface language, for an engine that holds no element: the app keeps
 * `<html lang>` on it (`'en'` when unset or without a document).
 */
export function documentLocale(): string {
    return typeof document === 'undefined'
        ? 'en'
        : document.documentElement.lang.trim() || 'en';
}

export interface WebVideoNativeAudioTracksConfig {
    video: HTMLVideoElement;
    refresh: () => void;
}

/**
 * The audio tracks of a native `<video>` source — a file Chromium plays
 * itself, or the audio relay's fMP4, which carries every track of the film
 * converted to AAC. Ids are the tracks' places in the list: a reloaded list
 * (a jump in the relayed film) keeps the same tracks in the same order.
 */
export class WebVideoNativeAudioTracks {
    private trackList: NativeAudioTrackListLike | null = null;
    private refreshListener: EventListener | null = null;
    private choice: AudioTrackChoice | null = null;
    private active = false;

    constructor(private readonly config: WebVideoNativeAudioTracksConfig) {}

    bind(): void {
        this.clear();
        this.active = true;
        const list = this.readList();
        if (list && typeof list.addEventListener === 'function') {
            const refresh: EventListener = () => {
                this.applyChoice();
                this.config.refresh();
            };
            this.trackList = list;
            this.refreshListener = refresh;
            for (const event of NATIVE_AUDIO_TRACK_EVENTS) {
                list.addEventListener(event, refresh);
            }
        }
    }

    clear(): void {
        const list = this.trackList;
        const listener = this.refreshListener;
        if (
            list &&
            listener &&
            typeof list.removeEventListener === 'function'
        ) {
            for (const event of NATIVE_AUDIO_TRACK_EVENTS) {
                list.removeEventListener(event, listener);
            }
        }
        this.trackList = null;
        this.refreshListener = null;
        this.choice = null;
        this.active = false;
    }

    getAudioTracks(): PlayerTrack[] {
        const entries = this.readTracks();
        if (entries.length === 0) {
            return [];
        }

        const locale = this.readLocale();
        // The element plays the first enabled track: only it shows as chosen.
        const playing = entries.find(({ track }) => track.enabled)?.track;
        const labels = nameAudioTracks(
            entries.map(({ track }) => track),
            locale
        );
        return entries.map(({ index, track }, position) => {
            return {
                id: index,
                label: labels[position] ?? '',
                selected: track === playing,
                language: track.language || undefined,
            };
        });
    }

    setAudioTrack(id: number): void {
        if (!Number.isInteger(id)) {
            return;
        }

        const entry = this.readTracks().find(({ index }) => index === id);
        if (!entry) {
            return;
        }
        this.choice = {
            index: id,
            language: entry.track.language ?? '',
            appliedTo: null,
        };
        this.applyChoice();
    }

    private applyChoice(): void {
        const choice = this.choice;
        if (!choice) {
            return;
        }

        const entries = this.readTracks();
        const target = entries.find(
            ({ index }) => index === choice.index
        )?.track;
        // Once per track object: never a tug of war with a later change, and
        // never a track of another film that happens to sit at that place.
        if (
            !target ||
            target === choice.appliedTo ||
            (target.language ?? '') !== choice.language
        ) {
            return;
        }
        choice.appliedTo = target;
        try {
            // The pick first, then the others off: the element never has
            // to play without a track in between. Already on: no write.
            if (!target.enabled) {
                target.enabled = true;
            }
            for (const { track } of entries) {
                if (track !== target && track.enabled) {
                    track.enabled = false;
                }
            }
        } catch {
            // A host that refuses the switch keeps playing its own track.
        }
    }

    private readTracks(): NativeAudioTrackEntry[] {
        const list = this.active ? this.readList() : null;
        if (!list) {
            return [];
        }

        const entries: NativeAudioTrackEntry[] = [];
        try {
            for (let index = 0; index < list.length; index += 1) {
                const track = list[index];
                if (track && typeof track.enabled === 'boolean') {
                    entries.push({ index, track });
                }
            }
        } catch {
            return [];
        }
        return entries;
    }

    private readList(): NativeAudioTrackListLike | null {
        try {
            const list = (this.config.video as { audioTracks?: unknown })
                .audioTracks as NativeAudioTrackListLike | null | undefined;
            return list && typeof list.length === 'number' ? list : null;
        } catch {
            return null;
        }
    }

    /** The app keeps `<html lang>` on its interface language. */
    private readLocale(): string {
        try {
            return (
                this.config.video.ownerDocument.documentElement.lang.trim() ||
                'en'
            );
        } catch {
            return 'en';
        }
    }
}
