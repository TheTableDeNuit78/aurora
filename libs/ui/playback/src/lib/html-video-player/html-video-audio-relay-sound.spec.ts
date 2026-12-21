import { decodedPictureWithoutSound } from './html-video-audio-relay-sound';

/**
 * Where Blink's `AudioVideoTracks` is off, the decoded byte counters tell a
 * film whose sound the browser dropped: picture decoded, not a byte of
 * sound — the relay then steps in (`HtmlVideoAudioRelay`, 3 s in).
 */
const counters = (audio?: number, video?: number) =>
    ({
        webkitAudioDecodedByteCount: audio,
        webkitVideoDecodedByteCount: video,
    }) as unknown as HTMLVideoElement;

describe('decodedPictureWithoutSound', () => {
    it('is true for picture without a byte of sound', () => {
        expect(decodedPictureWithoutSound(counters(0, 1))).toBe(true);
        expect(decodedPictureWithoutSound(counters(0, 482_000))).toBe(true);
    });

    it.each([
        ['nothing decoded at all: a film not started yet', 0, 0],
        ['no picture counter', 0, undefined],
        ['sound decoded', 12, 482_000],
        ['no sound counter (another browser)', undefined, 482_000],
    ])('is false for %s', (_label, audio, video) => {
        expect(decodedPictureWithoutSound(counters(audio, video))).toBe(false);
    });
});
