import type { PlayerTrack } from '../player-controls/player-controls.model';
import {
    type SubtitleFrameRate,
    clampSubtitleDelay,
    subtitleFrameRateScale,
} from '../player-controls/subtitle-style';
import {
    type ExternalSubtitleFile,
    type ParsedSubtitleCue,
    WEB_SUBTITLE_FILE_EXTENSIONS,
    decodeExternalSubtitleBytes,
    detectExternalSubtitleFormat,
    parseExternalSubtitleCues,
} from './external-subtitle-cues.util';
import { dialogueOnly } from './subtitle-dialogue-only.util';

/**
 * External track IDs live far above every engine ID space (hls.js/Shaka list
 * indices, native enumeration counters), so merged listings cannot collide.
 */
export const EXTERNAL_SUBTITLE_TRACK_ID_BASE = 100000;

interface ExternalSubtitleEntry {
    id: number;
    label: string;
    cues: ParsedSubtitleCue[];
    track: TextTrack | null;
    /** On the track now, each with its line: a delay re-times exactly. */
    placed: { readonly line: ParsedSubtitleCue; readonly cue: VTTCue }[];
    /** Idea 19: what this file was made for; each file keeps its own. */
    frameRate: SubtitleFrameRate;
}

/** Undefined where the runtime has no cues of its own. */
function cueConstructor() {
    return (
        globalThis as {
            VTTCue?: new (start: number, end: number, text: string) => VTTCue;
        }
    ).VTTCue;
}

export interface WebVideoExternalSubtitlesConfig {
    getVideo: () => HTMLVideoElement | null;
    /** Turns the engine-owned subtitle selection off when an external track is chosen. */
    deselectEngineSubtitles: () => void;
    refresh: () => void;
    /**
     * The film's second at the element's 0: the audio relay restarts the
     * film there, at its start and at each jump. Unset, or 0, when the
     * element's clock is the film's.
     */
    timelineOffset?: () => number;
}

/**
 * Owns user-loaded subtitle files for a web video engine. Each file becomes a
 * native `TextTrack` on the video element, so the browser renders the cues
 * (and `::cue` styling applies) regardless of which source engine is active.
 *
 * The subtitle delay is kept here and re-times these tracks: their cues are
 * fully owned here, so re-timing is exact. The relayed film's lines follow
 * the same value (C291 b, `web-video-film-subtitles.ts`, pushed by
 * `WebVideoSourceTracks`); engine/stream tracks arrive incrementally and are
 * left untouched. A relayed film's element counts from the relay's start:
 * the files' lines are placed at their second of the film less that start,
 * as the film's own lines are (3R-SOUS-TITRES-FICHIER-FILM-RELAYE-DECALES-F5).
 */
export class WebVideoExternalSubtitles {
    private entries: ExternalSubtitleEntry[] = [];
    private delaySeconds = 0;
    /** Idea 18: not a source's, it outlives them all. */
    private onlyDialogue = false;
    /** The relay's start the cues were last placed for. */
    private offsetSeconds = 0;
    private nextId = EXTERNAL_SUBTITLE_TRACK_ID_BASE;
    /**
     * Every TextTrack this session ever created. `addTextTrack` tracks cannot
     * be removed from the element, so ownership must outlive `clear()` — a
     * dropped-per-source set would let stale (or attach-failed) tracks
     * reappear in the native enumeration as ghost engine tracks.
     */
    private readonly createdTracks = new Set<TextTrack>();

    constructor(private readonly config: WebVideoExternalSubtitlesConfig) {}

    hasTracks(): boolean {
        return this.entries.length > 0;
    }

    /** True while an external track is the one actually rendering. */
    hasSelectedTrack(): boolean {
        return this.shownEntry() !== undefined;
    }

    ownsTrack(track: TextTrack): boolean {
        return this.createdTracks.has(track);
    }

    ownsTrackId(id: number): boolean {
        return this.entries.some((entry) => entry.id === id);
    }

    /** Parses and attaches the file; returns false when no cue was usable. */
    addFromFile(file: ExternalSubtitleFile): boolean {
        const cues = parseExternalSubtitleCues(file);
        if (cues.length === 0) {
            return false;
        }

        // The relay may have moved since the last file: all on the same start.
        this.syncTimeline();
        const entry: ExternalSubtitleEntry = {
            id: this.nextId,
            label: file.name,
            cues,
            track: null,
            placed: [],
            frameRate: 'film',
        };
        if (!this.attachEntry(entry)) {
            return false;
        }

        this.nextId += 1;
        this.entries.push(entry);
        this.select(entry.id);
        return true;
    }

    getTracks(): PlayerTrack[] {
        return this.entries.map((entry) => ({
            id: entry.id,
            label: entry.label,
            selected: entry.track?.mode === 'showing',
        }));
    }

    select(id: number): void {
        if (!this.ownsTrackId(id)) {
            return;
        }
        // Deselect the engine FIRST: hls.js reacts to `subtitleTrack = -1` by
        // disabling every subtitle-kind TextTrack on the element, which would
        // immediately undo a mode we had already set.
        this.config.deselectEngineSubtitles();
        for (const entry of this.entries) {
            if (entry.track) {
                entry.track.mode = entry.id === id ? 'showing' : 'hidden';
            }
        }
        this.config.refresh();
    }

    deselectAll(): void {
        for (const entry of this.entries) {
            if (entry.track) {
                entry.track.mode = 'hidden';
            }
        }
    }

    getDelay(): number {
        return this.delaySeconds;
    }

    setDelay(seconds: number): void {
        this.delaySeconds = clampSubtitleDelay(seconds);
        for (const entry of this.entries) {
            this.applyDelayToEntry(entry);
        }
        this.config.refresh();
    }

    isDialogueOnly(): boolean {
        return this.onlyDialogue;
    }

    /** Idea 18: the lines again, with the words only or as in the file. */
    setDialogueOnly(on: boolean): void {
        if (on === this.onlyDialogue) {
            return;
        }
        this.onlyDialogue = on;
        for (const entry of this.entries) {
            this.unplace(entry);
            this.place(entry);
        }
    }

    /** Undefined while no loaded file is the subtitle shown. */
    getFrameRate(): SubtitleFrameRate | undefined {
        return this.shownEntry()?.frameRate;
    }

    /** Of the file shown; the delay stays what it was. */
    setFrameRate(rate: SubtitleFrameRate): void {
        const entry = this.shownEntry();
        if (!entry) {
            return;
        }
        entry.frameRate = rate;
        this.applyDelayToEntry(entry);
        this.config.refresh();
    }

    /**
     * The element restarted (its `loadstart`): a relay that took the film,
     * jumped, or gave it back counts from another second of the film — the
     * files' lines move with it. Nothing when the start did not change.
     */
    syncTimeline(): void {
        const offset = this.config.timelineOffset?.() ?? 0;
        const next = Number.isFinite(offset) ? offset : 0;
        if (next === this.offsetSeconds) {
            return;
        }
        this.offsetSeconds = next;
        for (const entry of this.entries) {
            this.applyDelayToEntry(entry);
        }
    }

    /**
     * The element was emptied under a file shown: hls.js or mpegts.js
     * bringing a cut channel back reloads it, and Chromium then turns the
     * line on screen off but leaves it drawn (Blink's
     * `CueTimeline::OnReadyStateReset`) over the next ones, until its own
     * second comes back — never, on a live channel taken back at its edge.
     * Hidden, a track takes all its drawings away; shown again, it draws its
     * lines when their second comes (3R-SOUS-TITRES-COLLES-REPRISE-HLS-F5).
     */
    clearDrawnLines(): void {
        for (const entry of this.entries) {
            const track = entry.track;
            if (track?.mode !== 'showing') {
                continue;
            }
            track.mode = 'hidden';
            track.mode = 'showing';
        }
    }

    /** Per-source teardown: external files correct one specific stream. */
    clear(): void {
        for (const entry of this.entries) {
            this.detachEntry(entry);
        }
        this.entries = [];
        this.delaySeconds = 0;
    }

    private shownEntry(): ExternalSubtitleEntry | undefined {
        return this.entries.find((entry) => entry.track?.mode === 'showing');
    }

    private attachEntry(entry: ExternalSubtitleEntry): boolean {
        const video = this.config.getVideo();
        if (
            !video ||
            typeof video.addTextTrack !== 'function' ||
            typeof cueConstructor() !== 'function'
        ) {
            return false;
        }

        try {
            const track = video.addTextTrack('subtitles', entry.label);
            this.createdTracks.add(track);
            entry.track = track;
            this.place(entry);
            return true;
        } catch {
            // A mid-loop failure leaves an unremovable track on the element:
            // silence it so the half-populated cue set can never render. It
            // stays in `createdTracks`, so the enumeration keeps excluding it.
            this.detachEntry(entry);
            return false;
        }
    }

    private detachEntry(entry: ExternalSubtitleEntry): void {
        const track = entry.track;
        if (!track) {
            return;
        }
        this.unplace(entry);
        entry.track = null;
        track.mode = 'disabled';
    }

    /**
     * Every line of the file on its track, but one that only described
     * sounds while just the dialogue is wanted. Noted one by one, so a
     * failure half-way leaves exactly the cues to take off.
     */
    private place(entry: ExternalSubtitleEntry): void {
        const CueCtor = cueConstructor();
        if (!entry.track || !CueCtor) {
            return;
        }
        for (const line of entry.cues) {
            const text = this.onlyDialogue
                ? dialogueOnly(line.text)
                : line.text;
            if (!text) {
                continue;
            }
            const shifted = this.shiftCueTimes(line, entry.frameRate);
            const cue = new CueCtor(
                shifted.startSeconds,
                shifted.endSeconds,
                text
            );
            entry.track.addCue(cue);
            entry.placed.push({ line, cue });
        }
    }

    private unplace(entry: ExternalSubtitleEntry): void {
        try {
            for (const { cue } of entry.placed) {
                entry.track?.removeCue(cue);
            }
        } catch {
            // Best-effort: a track let go is disabled, which hides them.
        }
        entry.placed = [];
    }

    private applyDelayToEntry(entry: ExternalSubtitleEntry): void {
        for (const { line, cue } of entry.placed) {
            const shifted = this.shiftCueTimes(line, entry.frameRate);
            cue.startTime = shifted.startSeconds;
            cue.endTime = shifted.endSeconds;
        }
    }

    private shiftCueTimes(
        cue: ParsedSubtitleCue,
        frameRate: SubtitleFrameRate
    ): {
        startSeconds: number;
        endSeconds: number;
    } {
        // No clamping: negative cue times are valid VTTCue values that are
        // simply never active. Clamping early cues to [0, ~0] would stack
        // every pre-roll cue simultaneously at t=0 under a negative delay —
        // or, relayed, every line before the relay's start.
        const shift = this.delaySeconds - this.offsetSeconds;
        const scale = subtitleFrameRateScale(frameRate);
        return {
            startSeconds: cue.startSeconds * scale + shift,
            endSeconds: cue.endSeconds * scale + shift,
        };
    }
}

/**
 * Opens a one-shot subtitle file picker. Runs entirely in the renderer (works
 * in the PWA and Electron alike) and hands back the file's name and content —
 * no filesystem path ever enters the app, so nothing sensitive can be logged.
 */
export function pickExternalSubtitleFile(
    doc: Document,
    onPicked: (file: ExternalSubtitleFile) => void
): void {
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = WEB_SUBTITLE_FILE_EXTENSIONS.join(',');
    input.addEventListener('change', () => {
        const file = input.files?.[0];
        if (!file) {
            return;
        }
        const format = detectExternalSubtitleFormat(file.name);
        if (!format) {
            return;
        }
        // Raw bytes, not file.text(): legacy encodings (CP1251/1252, UTF-16)
        // are still common for downloaded subtitles and need detection.
        void file.arrayBuffer().then(
            (buffer) =>
                onPicked({
                    name: file.name,
                    format,
                    content: decodeExternalSubtitleBytes(buffer),
                }),
            () => undefined
        );
    });
    input.click();
}
