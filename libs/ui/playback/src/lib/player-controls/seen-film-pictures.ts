import { Injectable, signal } from '@angular/core';
import {
    type FilmPicture,
    drawFilmPicture,
    dropFilmPicture,
} from './film-picture';

/** One picture per this many seconds of film, at first. */
export const SEEN_PICTURE_STEP_SECONDS = 10;
/** About 31 MB at 240 × 135; full, half of them go and the step doubles. */
export const SEEN_PICTURES_LIMIT = 240;
/** Kept this long after the player closes: one often comes straight back. */
export const SEEN_PICTURES_KEPT_MS = 5 * 60_000;
/** 192 × 108 on the page, 240 × 135 in memory. */
const SCALE = 1.25;

/**
 * Idea 36, a film that streams: the parts already seen, one small picture
 * every ten seconds, taken from the player's own video as it plays. Nothing
 * is asked of the provider. One title at a time, in memory only; it outlives
 * the controls, which are made again at every restart of the stream.
 */
@Injectable({ providedIn: 'root' })
export class SeenFilmPictures {
    private key = '';
    private step = SEEN_PICTURE_STEP_SECONDS;
    /** By slot: the whole number of steps since the start of the film. */
    private pictures = new Map<number, FilmPicture>();
    /** The stream the last picture came from. */
    private source: string | null = null;
    /** The one of the title before: it may still be there for a moment. */
    private sourceBefore: string | null = null;
    /** Says that pictures came or went: `at` is read by the bar's label. */
    private readonly changed = signal(0);
    private forgetTimer: ReturnType<typeof setTimeout> | null = null;

    /** Called at every position; returns at once while the slot has one. */
    take(
        key: string,
        seconds: number,
        video: () => HTMLVideoElement | null
    ): void {
        this.stay();
        if (key !== this.key) {
            const before = this.source;
            this.forget();
            this.key = key;
            this.sourceBefore = before;
        }
        if (this.pictures.has(this.slot(seconds))) {
            return;
        }
        const from = video();
        // The title changes a moment before the film in the player does.
        if (!from || from.currentSrc === this.sourceBefore) {
            return;
        }
        const picture = drawFilmPicture(from, SCALE);
        if (!picture) {
            return;
        }
        this.source = from.currentSrc;
        if (this.pictures.size >= SEEN_PICTURES_LIMIT) {
            this.thin();
        }
        this.keep(this.pictures, this.slot(seconds), picture);
        this.changed.update((count) => count + 1);
    }

    /** The picture of that moment, if it was seen. */
    at(key: string, seconds: number): FilmPicture | null {
        this.changed();
        return key === this.key
            ? (this.pictures.get(this.slot(seconds)) ?? null)
            : null;
    }

    /** The player closed. */
    leave(): void {
        this.stay();
        this.forgetTimer = setTimeout(
            () => this.forget(),
            SEEN_PICTURES_KEPT_MS
        );
    }

    private stay(): void {
        if (this.forgetTimer !== null) {
            clearTimeout(this.forgetTimer);
            this.forgetTimer = null;
        }
    }

    private slot(seconds: number): number {
        return Math.floor(seconds / this.step);
    }

    /** The first picture of a slot stays; a second one is dropped. */
    private keep(
        pictures: Map<number, FilmPicture>,
        slot: number,
        picture: FilmPicture
    ): void {
        if (pictures.has(slot)) {
            dropFilmPicture(picture);
        } else {
            pictures.set(slot, picture);
        }
    }

    /** Twice the step: of two neighbours, one stays. */
    private thin(): void {
        this.step *= 2;
        const wider = new Map<number, FilmPicture>();
        this.pictures.forEach((picture, slot) =>
            this.keep(wider, Math.floor(slot / 2), picture)
        );
        this.pictures = wider;
    }

    private forget(): void {
        this.pictures.forEach(dropFilmPicture);
        this.pictures = new Map();
        this.step = SEEN_PICTURE_STEP_SECONDS;
        this.key = '';
        this.source = null;
        this.sourceBefore = null;
        this.changed.update((count) => count + 1);
    }
}
