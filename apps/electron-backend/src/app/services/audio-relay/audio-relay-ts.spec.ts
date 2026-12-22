import {
    DLNA_TS_FEATURES,
    relayTsHeaders,
    relayTsPadding,
    relayTsPlan,
    relayTsSecond,
    relayTsSlice,
} from './audio-relay-ts';

/**
 * The film as MPEG-TS with a length, for a DLNA TV (Hugo's Edenwood). What
 * the TV did on 1 Dec. 2026 (`notes/fenetre-1-1dec/tele-cast/`): it reads
 * byte ranges, the start, the middle and the end, then plays; a jump is a
 * `Range: bytes=X-`, X standing for second X / size × length.
 */
describe('audio-relay-ts', () => {
    it('relayTsPlan: never short — a 159 kb/s film came out 1.43 times its size as TS (16:13), so far more is announced; a 4000 kb/s one, 1.15 times', () => {
        const small = relayTsPlan({ durationSeconds: 600, bitRateKbps: 159, video: 'h264' });
        const sourceBytes = (600 * 159 * 1000) / 8;
        expect(small?.durationSeconds).toBe(600);
        expect((small?.sizeBytes ?? 0) / sourceBytes).toBeGreaterThan(1.43);
        expect((small?.sizeBytes ?? 0) / sourceBytes).toBeCloseTo(3.5, 1);
        // The film measured on the Edenwood: 17 101 796 bytes as TS.
        expect(small?.sizeBytes).toBeGreaterThan(17_101_796);

        const big = relayTsPlan({ durationSeconds: 7100, bitRateKbps: 4000, video: 'hevc' });
        expect((big?.sizeBytes ?? 0) / ((7100 * 4000 * 1000) / 8)).toBeCloseTo(1.15, 2);
        expect(Number.isInteger(big?.sizeBytes)).toBe(true);
    });

    it('relayTsPlan: none without a length, a bit rate, or a picture the TS carries as is (the MP4 then)', () => {
        const ok = { durationSeconds: 600, bitRateKbps: 2000, video: 'h264' };
        expect(relayTsPlan(ok)).not.toBeNull();
        expect(relayTsPlan({ ...ok, video: 'mpeg2video' })).not.toBeNull();
        for (const broken of [
            { ...ok, durationSeconds: null },
            { ...ok, durationSeconds: 0 },
            { ...ok, durationSeconds: Number.NaN },
            { ...ok, bitRateKbps: null },
            { ...ok, bitRateKbps: -5 },
            { ...ok, video: null },
            { ...ok, video: 'vp9' },
            { ...ok, video: 'av1' },
        ]) {
            expect(relayTsPlan(broken)).toBeNull();
        }
    });

    it('relayTsSlice: bytes=X-, X-Y, -N, none; null from the end on', () => {
        expect(relayTsSlice(undefined, 6000)).toEqual({ first: 0, last: 5999, partial: false });
        expect(relayTsSlice('bytes=0-', 6000)).toEqual({ first: 0, last: 5999, partial: true });
        expect(relayTsSlice('bytes=3000-', 6000)).toEqual({ first: 3000, last: 5999, partial: true });
        expect(relayTsSlice('bytes=10-19', 6000)).toEqual({ first: 10, last: 19, partial: true });
        expect(relayTsSlice('bytes=5990-9999', 6000)).toEqual({ first: 5990, last: 5999, partial: true });
        expect(relayTsSlice('bytes=-330', 6000)).toEqual({ first: 5670, last: 5999, partial: true });
        expect(relayTsSlice('bytes=-9000', 6000)).toEqual({ first: 0, last: 5999, partial: true });
        expect(relayTsSlice('bytes=6000-', 6000)).toBeNull();
        expect(relayTsSlice('bytes=20-10', 6000)).toBeNull();
        expect(relayTsSlice('bytes=-0', 6000)).toBeNull();
        // Not understood: the whole film (RFC 9110 lets a server ignore it).
        expect(relayTsSlice('items=1-2', 6000)).toEqual({ first: 0, last: 5999, partial: false });
        expect(relayTsSlice('bytes=-', 6000)).toEqual({ first: 0, last: 5999, partial: false });
    });

    it('relayTsSecond: the byte stands for its share of the film; never past its last second', () => {
        const plan = { durationSeconds: 600, sizeBytes: 6000 };
        expect(relayTsSecond(0, plan)).toBe(0);
        expect(relayTsSecond(3000, plan)).toBe(300);
        expect(relayTsSecond(5999, plan)).toBe(599);
        expect(relayTsSecond(5990, plan)).toBe(599);
        expect(relayTsSecond(-4, plan)).toBe(0);
    });

    it('relayTsHeaders: video/mpeg, its length, its byte ranges, DLNA.ORG_OP=11; Content-Range only for a Range', () => {
        const plan = { durationSeconds: 600, sizeBytes: 6000 };
        expect(relayTsHeaders({ first: 0, last: 5999, partial: false }, plan)).toEqual({
            'Content-Type': 'video/mpeg',
            'Cache-Control': 'no-store',
            'Accept-Ranges': 'bytes',
            'Content-Length': '6000',
            'transferMode.dlna.org': 'Streaming',
            'contentFeatures.dlna.org': DLNA_TS_FEATURES,
        });
        expect(relayTsHeaders({ first: 3000, last: 5999, partial: true }, plan)).toMatchObject({
            'Content-Length': '3000',
            'Content-Range': 'bytes 3000-5999/6000',
        });
        expect(DLNA_TS_FEATURES).toMatch(/^DLNA\.ORG_OP=11;DLNA\.ORG_CI=1;/);
    });

    it('relayTsPadding: whole empty TS packets (sync 0x47, PID 0x1FFF), made once', () => {
        const padding = relayTsPadding();
        expect(padding.length % 188).toBe(0);
        expect(padding.length).toBeGreaterThan(100_000);
        for (let at = 0; at < padding.length; at += 188) {
            expect(padding[at]).toBe(0x47);
            expect(((padding[at + 1] & 0x1f) << 8) | padding[at + 2]).toBe(0x1fff);
        }
        expect(relayTsPadding()).toBe(padding);
    });
});
