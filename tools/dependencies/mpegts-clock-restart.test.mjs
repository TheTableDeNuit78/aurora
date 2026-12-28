/**
 * Guards the second half of `patches/mpegts.js@<version>.patch`.
 *
 * A live MPEG-TS stream may restart its clock: a relaunched encoder, a channel
 * that loops a file. mpegts.js 1.8.2 moves the picture on, but its remuxer
 * drops every audio frame whose time is behind the expected one, so nothing
 * more is heard until the old time comes back and the player freezes
 * (measured on 20 Dec 2026: 6 runs out of 6, stopped at the first loop).
 *
 * The patch follows the clock in the TS demuxer, where both tracks are read:
 * a track that goes back by more than a second goes on from where it was, and
 * the other one takes the same shift. These tests drive the shipped bundle's
 * own functions.
 *
 * Retire this test together with the patch once mpegts.js does it itself.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const packagePath = require.resolve('mpegts.js/package.json');
const { main } = JSON.parse(readFileSync(packagePath, 'utf8'));
const bundle = readFileSync(path.join(path.dirname(packagePath), main), 'utf8');

const SECOND = 90_000;
const HOUR = 3600 * SECOND;
const WRAP = 2 ** 33;
const VIDEO = 256;
const AUDIO = 257;
const VIDEO_STEP = 3600; // 25 pictures a second
const AUDIO_STEP = 1920; // an AAC frame at 48 kHz

/** The demuxer's own clock functions, cut out of the shipped bundle. */
function clockFunctions() {
    const from = bundle.indexOf('t.prototype.followClock=function(');
    const to = bundle.indexOf('},t}(', from);
    assert.ok(from > 0 && to > from, 'the clock patch is not in the bundle');
    return new Function(
        `var t=function(){};${bundle.slice(from, to)}};return t.prototype;`
    )();
}

function ptsBytes(value) {
    const raw = ((value % WRAP) + WRAP) % WRAP;
    return Uint8Array.from([
        0x21 | (Math.floor(raw / 2 ** 30) << 1),
        Math.floor(raw / 2 ** 22) & 0xff,
        ((Math.floor(raw / 2 ** 15) & 0x7f) << 1) | 1,
        Math.floor(raw / 2 ** 7) & 0xff,
        ((raw & 0x7f) << 1) | 1,
    ]);
}

function pcrBytes(value) {
    const raw = ((value % WRAP) + WRAP) % WRAP;
    const data = new Uint8Array(12);
    data[6] = Math.floor(raw / 2 ** 25) & 0xff;
    data[7] = Math.floor(raw / 2 ** 17) & 0xff;
    data[8] = Math.floor(raw / 2 ** 9) & 0xff;
    data[9] = Math.floor(raw / 2) & 0xff;
    data[10] = (raw & 1) << 7;
    return data;
}

describe('mpegts.js live clock patch', () => {
    let demuxer;
    let out;

    beforeEach(() => {
        demuxer = Object.assign(Object.create(clockFunctions()), {
            config_: { isLive: true },
            pmt_: { common_pids: { h264: VIDEO, adts_aac: AUDIO } },
            pid_clocks_: {},
            clock_shift_: 0,
            timestamp_offset_: 0,
            last_pcr_base_: NaN,
        });
        out = { [VIDEO]: [], [AUDIO]: [] };
    });

    /** One packet as `parsePES` reads it: its time, then the shift. */
    const packet = (pid, time) => {
        const dts = demuxer.getTimestamp(ptsBytes(time), 0);
        const shifted = dts + demuxer.followClock(pid, dts);
        out[pid]?.push(shifted);
        return shifted;
    };

    /** `seconds` of picture and sound from `start`, interleaved by time. */
    const play = (start, seconds) => {
        const packets = [];
        for (let t = 0; t < seconds * SECOND; t += VIDEO_STEP)
            packets.push([t, VIDEO]);
        for (let t = 0; t < seconds * SECOND; t += AUDIO_STEP)
            packets.push([t, AUDIO]);
        packets.sort((a, b) => a[0] - b[0]);
        for (const [t, pid] of packets) {
            demuxer.getPcrBase(pcrBytes(start + t));
            packet(pid, start + t);
        }
    };

    /** Every track goes on, without a hole or a step back over 3 AAC frames. */
    const assertContinuous = () => {
        for (const pid of [VIDEO, AUDIO])
            for (let i = 1; i < out[pid].length; i++) {
                const step = out[pid][i] - out[pid][i - 1];
                assert.ok(
                    step > -3 * AUDIO_STEP && step < SECOND / 2,
                    `track ${pid}, packet ${i}: a step of ${step}`
                );
            }
    };
    const apart = () => Math.abs(out[VIDEO].at(-1) - out[AUDIO].at(-1));

    it('is in the source too, for whoever reads the patch', () => {
        const source = readFileSync(
            path.join(path.dirname(packagePath), 'src/demux/ts-demuxer.ts'),
            'utf8'
        );
        assert.match(
            source,
            /private followClock\(pid: number, dts: number\): number/
        );
        assert.match(source, /this\.audio_metadata_ = Object\.assign\(/);
    });

    it('goes on through a file looped three times, sound and picture together', () => {
        for (let loop = 0; loop < 4; loop++) play(126_000, 6);

        assertContinuous();
        assert.ok(out[VIDEO].at(-1) - out[VIDEO][0] > 23.9 * SECOND);
        assert.ok(apart() < SECOND / 10, `${apart()} apart`);
    });

    it('keeps them in sync when the sound of the loop ends before its picture', () => {
        for (let loop = 0; loop < 4; loop++) {
            play(126_000, 5);
            for (let t = 0; t < 0.4 * SECOND; t += VIDEO_STEP)
                packet(VIDEO, 126_000 + 5 * SECOND + t);
        }
        play(126_000, 1);

        const same = 126_000 + SECOND;
        assert.equal(packet(VIDEO, same), packet(AUDIO, same));
    });

    it('goes on when an encoder restarts after 20 hours', () => {
        play(20 * HOUR, 3);
        play(0, 3);

        assertContinuous();
        assert.ok(apart() < SECOND / 10);
    });

    it('goes on when the new times come before the new clock', () => {
        play(20 * HOUR, 3);
        packet(VIDEO, 0);
        packet(AUDIO, 0);
        play(VIDEO_STEP, 3);

        assertContinuous();
        assert.ok(apart() < SECOND / 10);
    });

    it('still crosses the 26.5 hour wraparound without a shift', () => {
        play(WRAP - 3 * SECOND, 6);

        assertContinuous();
        assert.equal(demuxer.clock_shift_, 0);
        assert.equal(demuxer.timestamp_offset_, WRAP);
    });

    it('is not moved by one wrong time, behind or ahead', () => {
        play(HOUR, 2);
        const next = HOUR + 2 * SECOND;
        for (const wrong of [10 * SECOND, 9 * HOUR]) {
            packet(VIDEO, wrong);
            assert.equal(packet(VIDEO, next), next);
            assert.equal(packet(AUDIO, next), next);
        }
        assert.equal(demuxer.clock_shift_, 0);
    });

    it('lets a small step back and a real jump ahead through as they are', () => {
        play(HOUR, 2);
        play(HOUR + 2 * SECOND - SECOND / 2, 2);
        assert.equal(out[VIDEO].at(-1), HOUR + 3.5 * SECOND - VIDEO_STEP);

        play(2 * HOUR, 2);
        assert.equal(out[AUDIO].at(-1) % AUDIO_STEP, (2 * HOUR) % AUDIO_STEP);
        assert.ok(out[VIDEO].at(-1) > 2 * HOUR);
        assert.equal(demuxer.clock_shift_, 0);
    });

    it('leaves a recorded file alone, and gives the shift to the other tracks', () => {
        play(HOUR, 2);
        play(0, 1);
        const shift = demuxer.clock_shift_;
        assert.ok(shift > 0);
        assert.equal(demuxer.followClock(999, 5), shift);

        demuxer.config_.isLive = false;
        demuxer.clock_shift_ = 0;
        assert.equal(demuxer.followClock(VIDEO, 5), 0);
    });
});

/**
 * A channel's sound may change on its way: a commercial at 44.1 kHz, a
 * programme in mono. The player is given a header for the new one, but
 * mpegts.js 1.8.2 goes on comparing with the very first: a header for every
 * frame as long as the second sound lasts, and none when the first comes back.
 * Heard on 28 Dec 2026, a tone of 1000 Hz back at 919, or half as loud, until
 * the next change. The patch compares with the last sound given.
 */
describe('mpegts.js patch for a sound that changes on its way', () => {
    const DESCRIBED = ['aac', 'ac-3', 'ec-3'];

    /**
     * The demuxer's own comparison and header, cut out of the shipped bundle.
     * The three descriptions it builds say here what their frame says.
     */
    function soundFunctions() {
        const from = bundle.indexOf(
            't.prototype.detectAudioMetadataChange=function('
        );
        const to = bundle.indexOf(
            '},t.prototype.dispatchPESPrivateDataDescriptor=',
            from
        );
        assert.ok(from > 0 && to > from, 'the sound functions have moved');
        const cut = bundle.slice(from, to);
        const built = [...cut.matchAll(/new ([\w$]+)\(/g)].map(
            ([, name]) => name
        );
        assert.equal(built.length, DESCRIBED.length);
        return new Function(
            'r',
            ...built,
            `var t=function(){};${cut}};return t.prototype;`
        )(
            { default: { v: () => undefined } },
            ...DESCRIBED.map(
                (codec) =>
                    function (frame) {
                        this.original_codec_mimetype = codec;
                        this.sampling_rate = frame.sampling_frequency;
                        this.channel_count = frame.channel_count;
                    }
            )
        );
    }

    /** One frame of a sound, under the names its codec gives them. */
    const frameOf = ([codec, rate, channels]) => {
        const said = {
            sampling_freq_index: rate,
            sampling_frequency: rate,
            sample_rate: rate,
            channel_config: channels,
            channel_count: channels,
            channel_mode: channels,
        };
        return codec === 'opus'
            ? { codec, meta: { codec, ...said } }
            : { codec, data: { ...said, data: new Uint8Array(8) } };
    };

    /** The headers given for these frames, each after its frame's place. */
    const headersOf = (sounds) => {
        const given = [];
        const demuxer = Object.assign(Object.create(soundFunctions()), {
            audio_track_: { id: 2 },
            media_info_: { isComplete: () => false },
        });
        sounds.map(frameOf).forEach((frame, at) => {
            demuxer.onTrackMetadata = (_kind, header) =>
                given.push([
                    at,
                    header.originalCodec,
                    header.audioSampleRate,
                    header.channelCount,
                ]);
            // The first one, as each codec's parser does.
            if (at === 0)
                demuxer.audio_metadata_ = {
                    ...(frame.meta ?? frame.data),
                    codec: frame.codec,
                };
            if (at === 0 || demuxer.detectAudioMetadataChange(frame))
                demuxer.dispatchAudioInitSegment(frame);
        });
        assert.equal(
            demuxer.audio_metadata_.data,
            undefined,
            'a piece of the stream is kept in memory'
        );
        return given;
    };

    for (const [first, second] of [
        [
            ['aac', 48_000, 2],
            ['aac', 44_100, 2],
        ],
        [
            ['aac', 48_000, 1],
            ['aac', 48_000, 2],
        ],
        [
            ['ac-3', 48_000, 6],
            ['ac-3', 48_000, 2],
        ],
        [
            ['mp3', 44_100, 2],
            ['mp3', 48_000, 1],
        ],
        [
            ['opus', 48_000, 2],
            ['opus', 48_000, 6],
        ],
        [
            ['aac', 48_000, 2],
            ['ec-3', 48_000, 6],
        ],
        [
            ['mp3', 48_000, 2],
            ['aac', 48_000, 2],
        ],
    ])
        it(`gives one header a change, back to the first sound too: ${first.join(' ')}, then ${second.join(' ')}`, () => {
            assert.deepEqual(
                headersOf([first, first, second, second, second, first, first]),
                [
                    [0, ...first],
                    [2, ...second],
                    [5, ...first],
                ]
            );
        });
});
