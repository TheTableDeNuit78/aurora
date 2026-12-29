import {
    PICTURE_FORMATS,
    applyPictureFormat,
    nextPictureFormat,
    pictureFormatLabelKey,
    supportedPictureFormats,
} from './picture-format';

const SCREEN = 16 / 9;
const TURNED_PHONE = 19.5 / 9;

/** Presses the button until it is back to the whole picture. */
function round(picture: number | undefined, screen: number): string[] {
    const seen: string[] = [];
    let format = 'no';
    do {
        format = nextPictureFormat(format, PICTURE_FORMATS, picture, screen);
        seen.push(format);
    } while (format !== 'no' && seen.length < 10);
    return seen;
}

function videoOf(width: number, height: number): HTMLVideoElement {
    const video = document.createElement('video');
    Object.defineProperty(video, 'videoWidth', { value: width });
    Object.defineProperty(video, 'videoHeight', { value: height });
    return video;
}

function stubSupports(answer: boolean | undefined): () => void {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
    Object.defineProperty(globalThis, 'CSS', {
        configurable: true,
        value: answer === undefined ? undefined : { supports: () => answer },
    });
    return () =>
        before
            ? Object.defineProperty(globalThis, 'CSS', before)
            : delete (globalThis as { CSS?: unknown }).CSS;
}

describe('the picture formats (3R-FORMAT-IMAGE-LECTEUR-F1)', () => {
    describe('what one press of the button goes to', () => {
        it.each([
            // The film's own bars, above and below: filled takes them off,
            // and enlarging it once more would change nothing.
            ['a 2.39:1 film on a PC', 2.39, SCREEN, ['cover', 'no']],
            // Nothing around a 16:9 file: only bars inside it can be left.
            ['a 16:9 film on a PC', SCREEN, SCREEN, ['zoom', 'no']],
            ['a 4:3 channel on a PC', 4 / 3, SCREEN, ['cover', 'zoom', 'no']],
            [
                'a 16:9 film on a turned phone',
                SCREEN,
                TURNED_PHONE,
                ['cover', 'zoom', 'no'],
            ],
            // Not known yet: every step, nothing guessed.
            [
                'a picture not there yet',
                undefined,
                SCREEN,
                ['cover', 'zoom', 'no'],
            ],
        ])('%s', (_name, picture, screen, steps) => {
            expect(round(picture, screen)).toEqual(steps);
        });

        it('comes back to the whole picture from a format chosen in ⚙', () => {
            for (const format of ['fill', '16:9', '4:3', 'unknown']) {
                expect(
                    nextPictureFormat(format, PICTURE_FORMATS, 4 / 3, SCREEN)
                ).toBe('no');
            }
        });

        it('never proposes a format the browser cannot draw', () => {
            const formats = PICTURE_FORMATS.filter(
                ({ value }) => value !== 'zoom'
            );
            expect(nextPictureFormat('cover', formats, 4 / 3, SCREEN)).toBe(
                'no'
            );
        });
    });

    it('offers the enlarged picture only with `object-view-box`', () => {
        const values = () =>
            supportedPictureFormats().map(({ value }) => value);
        for (const [answer, enlarged] of [
            [true, true],
            [false, false],
            [undefined, false],
        ] as const) {
            const restore = stubSupports(answer);
            try {
                expect(values().includes('zoom')).toBe(enlarged);
                expect(values()).toContain('cover');
            } finally {
                restore();
            }
        }
    });

    it('names each format, « 16:9 » by itself', () => {
        expect(pictureFormatLabelKey('cover')).toBe(
            'EMBEDDED_MPV.PLAYER.ASPECT_FILLED'
        );
        expect(pictureFormatLabelKey('16:9')).toBeNull();
    });

    describe('what it sets on the element', () => {
        const cut = (video: HTMLVideoElement) =>
            video.style.getPropertyValue('--picture-cut');

        it('the format, and nothing left of it back on the whole picture', () => {
            const video = videoOf(1920, 1080);
            applyPictureFormat(video, 'zoom');
            expect(video.dataset['pictureFormat']).toBe('zoom');
            applyPictureFormat(video, 'no');
            expect(video.hasAttribute('data-picture-format')).toBe(false);
            expect(cut(video)).toBe('');
        });

        it('enlarged: the bars of a 2.39:1 film inside a 16:9 file, 12.8 % above and below', () => {
            const video = videoOf(1920, 1080);
            applyPictureFormat(video, 'zoom');
            expect(cut(video)).toBe('12.81%');
        });

        it('enlarged: a file already that wide loses nothing', () => {
            const video = videoOf(2400, 1000);
            applyPictureFormat(video, 'zoom');
            expect(cut(video)).toBe('');
        });

        it('the other formats cut nothing of the file', () => {
            const video = videoOf(1920, 1080);
            applyPictureFormat(video, 'cover');
            expect(cut(video)).toBe('');
        });
    });
});
