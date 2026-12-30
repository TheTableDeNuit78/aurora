import {
    InjectionToken,
    type Provider,
    Signal,
    type Type,
    computed,
    effect,
    forwardRef,
    inject,
    signal,
    untracked,
} from '@angular/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { channelTunedAgain } from './channel-tuned-again';
import {
    PLAYER_PREFERRED_LANGUAGES,
    type PlayerPreferredLanguages,
    findPreferredAudioTrack,
    findPreferredSubtitleTrack,
} from './preferred-language';
import {
    PLAYER_START_PICTURE_FORMAT,
    drawnPictureFormat,
} from './picture-format';
import type {
    PlayerController,
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerTrack,
} from './player-controls.model';
import { titleMemoryKeys } from './title-memory-keys';
import { keptLabel, trackByLabel } from './track-by-label';

export { sessionKeyParts, titleMemoryKeys } from './title-memory-keys';

/** What the player view gives its controls: the title that plays. */
export interface PlayerTitleSource {
    /** `createPlaybackSessionKey` of the content: source and content scoped. */
    readonly playbackSessionKey: Signal<string>;
    /** What it reads: tells an M3U film from a channel (idea 4). */
    readonly resolvedPlayback?: Signal<
        Pick<
            ResolvedPortalPlayback,
            'streamUrl' | 'title' | 'contentInfo' | 'knownDurationSeconds'
        >
    >;
}

/** Provided by the player view; absent, the controls remember nothing. */
export const PLAYER_TITLE_SOURCE = new InjectionToken<PlayerTitleSource>(
    'PLAYER_TITLE_SOURCE'
);

/** The player view names its title: `providePlayerTitleSource(() => View)`. */
export function providePlayerTitleSource(
    view: () => Type<PlayerTitleSource>
): Provider {
    return { provide: PLAYER_TITLE_SOURCE, useExisting: forwardRef(view) };
}

/** Per device, like the old player's `lumen:player:prefs`. */
export const TITLE_MEMORY_STORAGE_KEY = 'aurora:player:title-memory';
/** The most recent titles kept; older ones are forgotten first. */
export const TITLE_MEMORY_LIMIT = 400;

/** What a title remembers. Tracks by label: their order changes by server. */
export interface TitleChoices {
    /** Label of the audio track chosen. */
    audio?: string;
    /** Label of the subtitle track chosen; `''` when turned off. */
    subtitles?: string;
    speed?: number;
    aspect?: string;
    /** Seconds; belongs to one file's subtitles, so kept per episode. */
    subtitleDelay?: number;
    /** When last written, to forget the oldest past the limit. */
    at: number;
}

type ChoiceField = Exclude<keyof TitleChoices, 'at'>;

/** Kept per title (per series for episodes); the delay is per file. */
const TITLE_FIELDS = ['audio', 'subtitles', 'speed', 'aspect'] as const;

interface TitleMemory {
    readonly title: TitleChoices | null;
    readonly file: TitleChoices | null;
}

const NO_MEMORY: TitleMemory = { title: null, file: null };

export interface TitleMemoryStore {
    read(key: string): TitleChoices | null;
    write(key: string, patch: Partial<Omit<TitleChoices, 'at'>>): void;
}

/** `localStorage`, bounded to the {@link TITLE_MEMORY_LIMIT} newest titles. */
export function localTitleMemoryStore(
    storage: () => Storage | null = () =>
        typeof localStorage === 'undefined' ? null : localStorage,
    now: () => number = Date.now
): TitleMemoryStore {
    const readAll = (): Record<string, TitleChoices> => {
        try {
            const raw = storage()?.getItem(TITLE_MEMORY_STORAGE_KEY);
            const parsed: unknown = raw ? JSON.parse(raw) : {};
            return parsed &&
                typeof parsed === 'object' &&
                !Array.isArray(parsed)
                ? (parsed as Record<string, TitleChoices>)
                : {};
        } catch {
            return {};
        }
    };
    return {
        read: (key) => readAll()[key] ?? null,
        write: (key, patch) => {
            const all = readAll();
            all[key] = { ...all[key], ...patch, at: now() };
            const keys = Object.keys(all);
            if (keys.length > TITLE_MEMORY_LIMIT) {
                keys.sort((a, b) => (all[b].at ?? 0) - (all[a].at ?? 0))
                    .slice(TITLE_MEMORY_LIMIT)
                    .forEach((old) => delete all[old]);
            }
            try {
                storage()?.setItem(
                    TITLE_MEMORY_STORAGE_KEY,
                    JSON.stringify(all)
                );
            } catch {
                // Storage full or refused: the choice lasts this playback.
            }
        },
    };
}

/** Tests pass these; the controls read them from the player view. */
export interface ControlsTitleMemoryOptions {
    readonly sessionKey?: Signal<string | null>;
    readonly store?: TitleMemoryStore;
    readonly preferredLanguages?: PlayerPreferredLanguages;
    readonly startFormat?: Signal<string>;
}

/**
 * Idea 35, the memory per title: the audio track, the subtitles (or none),
 * the speed, the picture format and the subtitle delay chosen for a title
 * come back the next time it plays, on this device (400 titles).
 *
 * Idea 36: a title that remembers no audio track, or no subtitles, starts
 * with the track in the language of the settings, when it has one. For the
 * subtitles, the sound decides (3R-ST-PREFERE-FORCEE): the full track over a
 * sound in another language, only a forced one over a sound in theirs.
 *
 * Idea 4: a title that remembers no picture format starts in the one the
 * settings give films, series or channels; it is not written down as its own.
 *
 * The controls' menus run their commands through {@link controller}, which
 * writes each choice down; when a title starts, each remembered choice is
 * applied once, as soon as the engine can take it (tracks listed, playback
 * running). A choice made before that wins over the memory.
 */
export class ControlsTitleMemory {
    private readonly store: TitleMemoryStore;
    private readonly preferred: PlayerPreferredLanguages;
    /** The format of the settings for what plays, `no` for the whole one. */
    readonly startFormat: Signal<string>;
    private readonly sessionKey: Signal<string | null>;
    private readonly keys: Signal<{ title: string; file: string } | null>;
    private applied = new Set<ChoiceField>();
    private appliedFor: string | null = null;
    /**
     * The sound asked for this title, before the engine says it plays it:
     * the preferred subtitles are read against it (full or forced track).
     */
    private askedSound: PlayerTrack | undefined;
    /** Read once when a title starts: the engine's snapshots come often. */
    private memory: TitleMemory = NO_MEMORY;
    private wrapped: {
        source: PlayerController;
        result: PlayerController;
    } | null = null;
    private readonly subtitleChoices = signal(0);
    /** Counts the subtitles chosen by hand, « none » too (idea 16). */
    readonly subtitlesChosen = this.subtitleChoices.asReadonly();

    constructor(
        /** The engine's controller, as the controls receive it. */
        private readonly source: () => PlayerController,
        options: ControlsTitleMemoryOptions = {}
    ) {
        this.store = options.store ?? localTitleMemoryStore();
        const none = signal('').asReadonly();
        this.preferred = options.preferredLanguages ??
            inject(PLAYER_PREFERRED_LANGUAGES, { optional: true }) ?? {
                audio: none,
                subtitles: none,
            };
        this.startFormat =
            options.startFormat ??
            inject(PLAYER_START_PICTURE_FORMAT, { optional: true }) ??
            signal('no').asReadonly();
        this.sessionKey =
            options.sessionKey ??
            inject(PLAYER_TITLE_SOURCE, { optional: true })
                ?.playbackSessionKey ??
            computed(() => null);
        this.keys = computed(() => {
            const key = this.sessionKey();
            return key ? titleMemoryKeys(key) : null;
        });
        const tunedAgain = channelTunedAgain(this.sessionKey);
        effect(() => {
            const keys = this.keys();
            const anew = tunedAgain();
            if (keys?.file !== this.appliedFor) {
                // A new title: each of its choices may be applied once.
                this.appliedFor = keys?.file ?? null;
                this.applied = new Set();
                this.askedSound = undefined;
                this.memory = keys
                    ? untracked(() => this.readMemory(keys))
                    : NO_MEMORY;
            } else if (keys && anew) {
                // Its engine starts by the settings, its tracks not listed yet.
                this.applied.delete('audio');
                this.applied.delete('subtitles');
                this.memory = untracked(() => this.readMemory(keys));
            }
            // Nothing left to apply: the effect stops following the engine
            // (it reads no state) until the next title.
            if (!keys || !this.pending()) {
                return;
            }
            const controller = this.source();
            const state = controller.state();
            const capabilities = controller.capabilities();
            untracked(() => this.restore(state, capabilities));
        });
    }

    /** The controller whose commands remember what the menus choose. */
    controller(): PlayerController {
        const source = this.source();
        if (this.wrapped?.source !== source) {
            this.wrapped = { source, result: this.remembering(source) };
        }
        return this.wrapped.result;
    }

    private remembering(source: PlayerController): PlayerController {
        const raw = source.commands;
        const overrides: Partial<PlayerControlsCommands> = {
            setAudioTrack: (id) => {
                const tracks = source.state().audioTracks;
                this.askedSound = tracks.find((track) => track.id === id);
                this.remember('audio', labelOf(tracks, id));
                raw.setAudioTrack(id);
            },
            setSubtitleTrack: (id) => {
                this.remember(
                    'subtitles',
                    id < 0 ? '' : labelOf(source.state().subtitleTracks, id)
                );
                raw.setSubtitleTrack(id);
            },
            // 3R-TEL-SOUS-TITRES-EMBLEE-F5: a line of the film's subtitles,
            // chosen before its relay, is remembered like any subtitle.
            chooseFilmSubtitle: (index) => {
                this.remember(
                    'subtitles',
                    labelOf(source.state().filmSubtitleLines ?? [], index)
                );
                raw.chooseFilmSubtitle?.(index);
            },
            setPlaybackSpeed: (speed) => {
                // APK-MOBILE.md, 4.24: a channel opens at the pace it comes
                // in. Faster, it would run dry each time.
                const kept = source.state().isLive ? undefined : speed;
                this.remember('speed', kept);
                raw.setPlaybackSpeed(speed);
            },
            setAspectRatio: (value) => {
                this.remember('aspect', value);
                raw.setAspectRatio(value);
            },
            // A file of subtitles picked by hand: no other track replaces it.
            // Not remembered: the file is not there the next time.
            addExternalSubtitleFile: () => {
                this.applied.add('subtitles');
                raw.addExternalSubtitleFile();
            },
            setSubtitleDelay: (seconds) => {
                this.remember('subtitleDelay', seconds);
                raw.setSubtitleDelay(seconds);
            },
        };
        // Every other command reaches the engine's own, bound to it.
        const commands = new Proxy(raw, {
            get: (target, name, receiver) => {
                const own = overrides[name as keyof PlayerControlsCommands];
                if (own) {
                    return own;
                }
                const value = Reflect.get(target, name, receiver);
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });
        return {
            capabilities: source.capabilities,
            state: source.state,
            commands,
        };
    }

    private remember<F extends ChoiceField>(
        field: F,
        value: TitleChoices[F] | undefined
    ): void {
        // Chosen by hand: neither the memory nor a preference replaces it.
        this.applied.add(field);
        if (field === 'subtitles') this.subtitleChoices.update((n) => n + 1);
        const keys = untracked(this.keys);
        if (!keys || value === undefined) {
            return;
        }
        this.store.write(field === 'subtitleDelay' ? keys.file : keys.title, {
            [field]: value,
        });
    }

    private readMemory(keys: { title: string; file: string }): TitleMemory {
        const title = this.store.read(keys.title);
        return {
            title,
            file: keys.file === keys.title ? title : this.store.read(keys.file),
        };
    }

    /** What a field restores: the title's choice, else the settings'. */
    private wanted(field: (typeof TITLE_FIELDS)[number]): unknown {
        if (field === 'aspect') {
            return this.wantedFormat();
        }
        const remembered = this.memory.title?.[field];
        return remembered === undefined && field !== 'speed'
            ? this.preferred[field]() || undefined
            : remembered;
    }

    /** « Whole » in the settings asks for nothing: a player starts with it. */
    private wantedFormat(): string | undefined {
        const start = this.startFormat();
        return (
            this.memory.title?.aspect ?? (start === 'no' ? undefined : start)
        );
    }

    /** Whether a remembered choice still waits for the engine. */
    private pending(): boolean {
        const { file } = this.memory;
        return (
            TITLE_FIELDS.some(
                (field) =>
                    this.wanted(field) !== undefined && !this.applied.has(field)
            ) ||
            (file?.subtitleDelay !== undefined &&
                !this.applied.has('subtitleDelay'))
        );
    }

    private restore(
        state: PlayerControlsState,
        capabilities: PlayerControlsCapabilities
    ): void {
        const { title, file } = this.memory;
        const commands = this.source().commands;
        const running = state.status === 'playing' || state.status === 'paused';

        this.once('audio', this.wanted('audio'), () => {
            if (!capabilities.audioTracks || state.audioTracks.length === 0) {
                return false;
            }
            const track =
                trackByLabel(state.audioTracks, title?.audio) ??
                findPreferredAudioTrack(
                    state.audioTracks,
                    this.preferred.audio()
                );
            if (track && !track.selected) {
                this.askedSound = track;
                commands.setAudioTrack(track.id);
            }
            return true;
        });
        this.once('subtitles', this.wanted('subtitles'), () => {
            if (!capabilities.subtitles || state.subtitleTracks.length === 0) {
                return false;
            }
            if (title?.subtitles === '') {
                // Even with none on: the settings' own may be on its way, and
                // told on a moment later (Android's player).
                commands.setSubtitleTrack(-1);
                return true;
            }
            const kept = trackByLabel(state.subtitleTracks, title?.subtitles);
            // The sound decides between the full and the forced track: no
            // sound listed while nothing plays yet, it may still come.
            if (!kept && state.audioTracks.length === 0 && !running) {
                return false;
            }
            const track =
                kept ??
                findPreferredSubtitleTrack(
                    state.subtitleTracks,
                    this.preferred.subtitles(),
                    this.askedSound ??
                        state.audioTracks.find((sound) => sound.selected)
                );
            if (track && !track.selected) {
                commands.setSubtitleTrack(track.id);
            }
            return true;
        });
        this.once('speed', title?.speed, () => {
            if (!capabilities.playbackSpeed || !running) {
                return false;
            }
            // Nor one kept for a channel before that. A programme of its
            // past plays under the same key, and has its speed.
            if (
                !state.isLive &&
                title?.speed !== undefined &&
                state.playbackSpeed !== title.speed
            ) {
                commands.setPlaybackSpeed(title.speed);
            }
            return true;
        });
        const wantedFormat = this.wantedFormat();
        this.once('aspect', wantedFormat, () => {
            // Before the first picture, so it never shows in two sizes.
            if (!capabilities.aspectRatio) {
                return false;
            }
            const aspect = drawnPictureFormat(
                wantedFormat,
                state.aspectPresets
            );
            if (aspect !== undefined && state.aspectRatio !== aspect) {
                commands.setAspectRatio(aspect);
            }
            return true;
        });
        this.once('subtitleDelay', file?.subtitleDelay, () => {
            if (!capabilities.subtitleDelay || !running) {
                return false;
            }
            const delay = file?.subtitleDelay;
            if (delay !== undefined && state.subtitleDelaySeconds !== delay) {
                commands.setSubtitleDelay(delay);
            }
            return true;
        });
    }

    /** Runs a remembered choice until the engine takes it, then never again. */
    private once(
        field: ChoiceField,
        value: unknown,
        apply: () => boolean
    ): void {
        if (value === undefined || this.applied.has(field)) {
            return;
        }
        if (apply()) {
            this.applied.add(field);
        }
    }
}

function labelOf(tracks: PlayerTrack[], id: number): string | undefined {
    const track = tracks.find((one) => one.id === id);
    return track && keptLabel(track);
}
