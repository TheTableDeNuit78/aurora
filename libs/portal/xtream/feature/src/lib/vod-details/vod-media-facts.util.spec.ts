import { vodMediaFacts } from './vod-media-facts.util';

// Idea 5 (CHOISIES.md:25): the old sheet's quality chips
// (MediaChips.tsx:19-52), from the provider's scan only.

describe('vodMediaFacts', () => {
    it("reads ffprobe's video stream: « 4K », « H.265 », the bit rate and the frame rate", () => {
        expect(
            vodMediaFacts({
                video: {
                    codec_name: 'hevc',
                    width: 3840,
                    height: 1600,
                    avg_frame_rate: '24000/1001',
                },
                bitrate: 8200,
            })
        ).toEqual({
            resolution: { label: '4K', tooltip: '3840×1600 px' },
            codec: 'H.265',
            bitrate: '8.2 Mb/s',
            frameRate: '23.98',
        });
    });

    it('keeps the other labels as they are, and names the common codecs as the old sheet did', () => {
        const facts = (video: Record<string, unknown>) =>
            vodMediaFacts({ video });
        expect(
            facts({ width: 1920, height: 1080, codec_name: 'h264' })
        ).toMatchObject({
            resolution: { label: '1080p', tooltip: '1920×1080 px' },
            codec: 'H.264',
        });
        expect(
            facts({ width: 1280, height: 720, codec_name: 'av1' })?.codec
        ).toBe('AV1');
        expect(facts({ codec_name: 'vp9' })?.codec).toBe('VP9');
        expect(facts({ codec_name: 'mpeg4' })?.codec).toBe('MPEG4');
        expect(
            facts({
                codec_long_name: 'H.265 / HEVC (High Efficiency Video Coding)',
            })?.codec
        ).toBe('H.265');
    });

    it("reads the panels' other shapes: the codec alone in a list, coded sizes, the size beside the stream", () => {
        // The fake server's shape, and many panels': no sizes at all.
        expect(
            vodMediaFacts({ video: ['H.264'], audio: ['AAC'], bitrate: 4200 })
        ).toEqual({
            resolution: null,
            codec: 'H.264',
            bitrate: '4.2 Mb/s',
            frameRate: null,
        });
        expect(
            vodMediaFacts({ video: { coded_width: 1920, coded_height: 1080 } })
                ?.resolution?.label
        ).toBe('1080p');
        expect(
            vodMediaFacts({ video: [], width: '1280', height: '720' })
                ?.resolution
        ).toEqual({ label: '720p', tooltip: '1280×720 px' });
    });

    it('takes the stream bit rate (b/s) when the provider gives none, and writes small ones in kb/s', () => {
        expect(vodMediaFacts({ video: { bit_rate: '950000' } })?.bitrate).toBe(
            '950 kb/s'
        );
        expect(
            vodMediaFacts({ video: { bit_rate: '950000' }, bitrate: 0 })
                ?.bitrate
        ).toBe('950 kb/s');
        // Bits per second where kb/s belong is not read as 4 Gb/s.
        expect(vodMediaFacts({ bitrate: 4_200_000 })).toBeNull();
    });

    it('tries each frame rate in turn: a « 0/0 » average does not hide the nominal one', () => {
        expect(
            vodMediaFacts({
                video: { avg_frame_rate: '0/0', r_frame_rate: '25/1' },
            })?.frameRate
        ).toBe('25');
        expect(vodMediaFacts({ video: { fps: 29.97 } })?.frameRate).toBe(
            '29.97'
        );
        expect(vodMediaFacts({ video: { avg_frame_rate: '25/0' } })).toBeNull();
    });

    it('shows nothing the scan does not state: no info, an array, empty values, a size its own height contradicts', () => {
        expect(vodMediaFacts(null)).toBeNull();
        expect(vodMediaFacts([])).toBeNull();
        expect(vodMediaFacts({ video: [], audio: [], bitrate: 0 })).toBeNull();
        expect(
            vodMediaFacts({ video: { codec_name: '  ', width: 0 } })
        ).toBeNull();
        // 1440×1080 is anamorphic 1080, not « 720p »: no label at all.
        expect(
            vodMediaFacts({
                video: { width: 1440, height: 1080, codec_name: 'h264' },
            })
        ).toEqual({
            resolution: null,
            codec: 'H.264',
            bitrate: null,
            frameRate: null,
        });
    });
});
