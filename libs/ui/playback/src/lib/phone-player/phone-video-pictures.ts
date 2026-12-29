import {
    pictureCutOf,
    pictureRatioOf,
} from '../player-controls/picture-format';
import { subtitlePicturePlace } from '../web-video-support/subtitle-picture-place';
import type { SubtitleCuePicture } from '../web-video-support/web-video-subtitle-pictures';

/**
 * The subtitles of a film Android plays that are pictures (a Blu-ray's, a
 * DVD's), where the PC puts them on the film (`subtitlePicturePlace`): in the
 * box of its lines, which is as large as the `<video>`.
 */
export class PhoneVideoPictures {
    private shown: ReadonlyArray<{
        readonly picture: SubtitleCuePicture;
        readonly image: HTMLImageElement;
    }> = [];
    private readonly sizes = new ResizeObserver(() => this.place());
    private readonly format = new MutationObserver(() => this.place());

    constructor(
        private readonly video: HTMLVideoElement,
        private readonly box: HTMLElement
    ) {
        this.sizes.observe(box);
        this.format.observe(video, {
            attributeFilter: ['data-picture-format', 'style'],
        });
    }

    /** Told again at each report, most often the same. */
    show(pictures: readonly SubtitleCuePicture[]): void {
        const same =
            pictures.length === this.shown.length &&
            pictures.every(({ id }, at) => id === this.shown[at].picture.id);
        if (same) return;
        this.shown.forEach(({ image }) => image.remove());
        this.shown = pictures.map((picture) => {
            const image = this.box.ownerDocument.createElement('img');
            image.alt = '';
            image.decoding = 'sync';
            image.src = picture.url;
            this.box.append(image);
            return { picture, image };
        });
        this.place();
    }

    destroy(): void {
        this.sizes.disconnect();
        this.format.disconnect();
        this.show([]);
    }

    private place(): void {
        const { video, box } = this;
        const ratio = pictureRatioOf(video);
        const room = { width: box.clientWidth, height: box.clientHeight };
        if (!this.shown.length || !ratio || !room.width || !room.height) return;
        // Alone in Android's small window, the film is whole.
        const alone = box.hasAttribute('popover');
        const view = {
            room,
            video: { left: 0, top: 0, ...room },
            ratio,
            fit: alone ? 'contain' : getComputedStyle(video).objectFit,
            cut: alone ? { height: 0, width: 0 } : pictureCutOf(video),
        };
        for (const { picture, image } of this.shown) {
            const place = subtitlePicturePlace(picture, view);
            const { style } = image;
            style.left = `${place.left}px`;
            style.top = `${place.top}px`;
            style.width = `${place.width}px`;
            style.height = `${place.height}px`;
            style.setProperty('--picture-below', `${place.below}px`);
        }
    }
}
