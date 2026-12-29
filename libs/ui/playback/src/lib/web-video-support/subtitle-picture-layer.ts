import { pictureRatioOf } from '../player-controls/picture-format';
import { type FilmView, subtitlePicturePlace } from './subtitle-picture-place';
import {
    isPictureSubtitleTrack,
    pictureOfCue,
    type SubtitleCuePicture,
} from './web-video-subtitle-pictures';

/**
 * Shows the subtitles that are pictures (idea 17) over the film: one `<img>`,
 * on the picture of the last line due on the track that shows.
 *
 * The next picture is read ahead, and a picture takes the place of the one
 * before only once it is ready to be drawn: no hole between two lines. One
 * the relay no longer keeps shows nothing, and the film goes on.
 */

const LIST_EVENTS = ['addtrack', 'removetrack', 'change'] as const;
/**
 * `timeupdate`: a line that arrives says nothing, and one taken off the track
 * while it shows (a jump) does not always say so.
 */
const VIDEO_EVENTS = [
    'timeupdate',
    'seeked',
    'emptied',
    'loadedmetadata',
    'resize',
] as const;

/** The room under the picture, for the sheet: the dock takes it first. */
const BELOW_PROPERTY = '--picture-below';

export class SubtitlePictureLayer {
    private readonly followed = new Set<TextTrack>();
    /** The address of the picture due now, ready or not. */
    private due: string | null = null;
    private shown: SubtitleCuePicture | null = null;
    /** The picture read ahead. */
    private next: { url: string; image: HTMLImageElement } | null = null;
    private sizes: ResizeObserver | null = null;
    private format: MutationObserver | null = null;

    /** `image` fills nothing by itself: its parent is the player's room. */
    constructor(
        private readonly video: HTMLVideoElement,
        private readonly image: HTMLImageElement
    ) {}

    attach(): void {
        const list = this.video.textTracks;
        if (typeof list?.addEventListener !== 'function') return;
        for (const event of LIST_EVENTS)
            list.addEventListener(event, this.follow);
        for (const event of VIDEO_EVENTS)
            this.video.addEventListener(event, this.refresh);
        this.follow();
    }

    destroy(): void {
        const list = this.video.textTracks;
        for (const event of LIST_EVENTS)
            list?.removeEventListener?.(event, this.follow);
        for (const event of VIDEO_EVENTS)
            this.video.removeEventListener(event, this.refresh);
        this.followed.forEach((track) =>
            track.removeEventListener('cuechange', this.refresh)
        );
        this.followed.clear();
        this.sizes?.disconnect();
        this.format?.disconnect();
        this.next = null;
        this.hide();
    }

    /** A track came, or another one shows. */
    private readonly follow = (): void => {
        for (const track of Array.from(this.video.textTracks)) {
            if (!isPictureSubtitleTrack(track) || this.followed.has(track))
                continue;
            if (this.followed.size === 0) this.watchPlace();
            this.followed.add(track);
            track.addEventListener('cuechange', this.refresh);
        }
        this.refresh();
    };

    private readonly refresh = (): void => {
        // Every film without such a track, and every channel, stops here.
        if (this.followed.size === 0) return;
        const track = Array.from(this.followed).find(
            ({ mode }) => mode === 'showing'
        );
        const picture = track ? lastDue(track) : null;
        if (!picture) this.hide();
        else if (picture.url !== this.due) this.bring(picture);
        else if (this.shown) this.place();
        if (track) this.readAhead(track);
    };

    private bring(picture: SubtitleCuePicture): void {
        const { url } = picture;
        this.due = url;
        this.read(url)
            .decode()
            .then(
                () => {
                    if (this.due === url) this.show(picture);
                },
                () => {
                    if (this.due === url) this.clear();
                }
            );
    }

    /** The one read ahead when it is it, or read now. */
    private read(url: string): HTMLImageElement {
        if (this.next?.url === url) return this.next.image;
        const image = this.image.ownerDocument.createElement('img');
        image.src = url;
        return image;
    }

    private readAhead(track: TextTrack): void {
        const picture = nextOf(track, this.video.currentTime);
        if (!picture || picture.url === this.next?.url) return;
        this.next = { url: picture.url, image: this.read(picture.url) };
    }

    private show(picture: SubtitleCuePicture): void {
        this.shown = picture;
        this.image.src = picture.url;
        // The height the dock gives it is this picture's from its first
        // frame: only the dock's own coming and going slides.
        this.image.style.transition = 'none';
        this.place();
        void this.image.offsetWidth;
        this.image.style.transition = '';
    }

    private hide(): void {
        this.due = null;
        this.clear();
    }

    private clear(): void {
        if (!this.shown) return;
        this.shown = null;
        this.image.hidden = true;
        this.image.removeAttribute('src');
    }

    private readonly place = (): void => {
        if (!this.shown) return;
        const view = this.view();
        this.image.hidden = !view;
        if (!view) return;
        const place = subtitlePicturePlace(this.shown, view);
        const { style } = this.image;
        style.left = `${place.left}px`;
        style.top = `${place.top}px`;
        style.width = `${place.width}px`;
        style.height = `${place.height}px`;
        style.setProperty(BELOW_PROPERTY, `${place.below}px`);
    };

    /** How the film is drawn now; null before its size is known. */
    private view(): FilmView | null {
        const { video } = this;
        const room = this.image.parentElement;
        const ratio = pictureRatioOf(video);
        if (!room?.clientWidth || !room.clientHeight || !ratio) return null;
        const enlarged = video.dataset['pictureFormat'] === 'zoom';
        const cut = enlarged
            ? Number.parseFloat(video.style.getPropertyValue('--picture-cut'))
            : 0;
        return {
            room: { width: room.clientWidth, height: room.clientHeight },
            video: {
                left: video.offsetLeft,
                top: video.offsetTop,
                width: video.offsetWidth,
                height: video.offsetHeight,
            },
            ratio,
            fit: getComputedStyle(video).objectFit,
            cut: Number.isFinite(cut) ? cut / 100 : 0,
        };
    }

    /** The player grows or shrinks, or its picture button is pressed. */
    private watchPlace(): void {
        const room = this.image.parentElement;
        if (typeof ResizeObserver === 'function') {
            this.sizes ??= new ResizeObserver(this.place);
            this.sizes.observe(this.video);
            if (room) this.sizes.observe(room);
        }
        if (typeof MutationObserver === 'function') {
            this.format ??= new MutationObserver(this.place);
            this.format.observe(this.video, {
                attributeFilter: ['data-picture-format', 'style'],
            });
        }
    }
}

/** The picture of the last line due now: one ends as the next one starts. */
function lastDue(track: TextTrack): SubtitleCuePicture | null {
    let last: TextTrackCue | null = null;
    for (const cue of Array.from(track.activeCues ?? [])) {
        if (!last || cue.startTime >= last.startTime) last = cue;
    }
    return last && pictureOfCue(last);
}

/** The picture of the first line after `now`; a track's cues are in order. */
function nextOf(track: TextTrack, now: number): SubtitleCuePicture | null {
    const { cues } = track;
    if (!cues) return null;
    let from = 0;
    let to = cues.length;
    while (from < to) {
        const middle = (from + to) >> 1;
        if (cues[middle].startTime > now) to = middle;
        else from = middle + 1;
    }
    return from < cues.length ? pictureOfCue(cues[from]) : null;
}
