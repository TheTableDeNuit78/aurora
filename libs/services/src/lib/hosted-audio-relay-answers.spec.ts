import { HOSTED_AUDIO_RELAY_STREAM_PATH } from '@iptvnator/shared/interfaces';
import {
    readFilmTracks,
    readOpenResult,
    readSubtitleTracks,
} from './hosted-audio-relay-answers';

const API = 'http://192.168.1.20:3000';
const STREAM = `${HOSTED_AUDIO_RELAY_STREAM_PATH}/tok`;
const UNAVAILABLE = { ok: false, reason: 'unavailable' };
const FRE_SUB = { index: 0, language: 'fre', title: '' };
const ENG_SUB = { index: 2, language: 'eng', title: 'SDH' };

/**
 * C416 A: the server's answers, read apart from the bridge since they load
 * with the first ask (`hosted-audio-relay-bridge.spec.ts` reads them through
 * the bridge; these read each refusal directly).
 */
describe('hosted audio relay answers', () => {
    describe('readOpenResult', () => {
        it('reads an open relay at this device address, its length when it is one', () => {
            expect(
                readOpenResult(
                    {
                        ok: true,
                        token: 'tok',
                        url: STREAM,
                        durationSeconds: 5400,
                    },
                    API
                )
            ).toStrictEqual({
                ok: true,
                token: 'tok',
                url: `${API}${STREAM}`,
                durationSeconds: 5400,
            });
        });

        it.each([
            ['missing', undefined],
            ['zero', 0],
            ['below zero', -5],
            ['endless', Number.POSITIVE_INFINITY],
            ['written as text', '5400'],
        ])('leaves out a length %s', (_label, durationSeconds) => {
            expect(
                readOpenResult(
                    { ok: true, token: 'tok', url: STREAM, durationSeconds },
                    API
                )
            ).toStrictEqual({ ok: true, token: 'tok', url: `${API}${STREAM}` });
        });

        it('opens nothing for an answer that is not an object, null included', () => {
            expect(readOpenResult(null, API)).toStrictEqual(UNAVAILABLE);
            expect(readOpenResult(undefined, API)).toStrictEqual(UNAVAILABLE);
            expect(readOpenResult('ok', API)).toStrictEqual(UNAVAILABLE);
        });

        it('opens nothing unless the server says ok, even with a token and its stream', () => {
            expect(
                readOpenResult(
                    {
                        ok: false,
                        token: 'tok',
                        url: STREAM,
                        reason: 'no-audio',
                    },
                    API
                )
            ).toStrictEqual({ ok: false, reason: 'no-audio' });
            expect(
                readOpenResult({ ok: 'true', token: 'tok', url: STREAM }, API)
            ).toStrictEqual(UNAVAILABLE);
        });

        it('opens nothing for a token that is not text, or a stream not its own', () => {
            expect(
                readOpenResult(
                    {
                        ok: true,
                        token: 7,
                        url: `${HOSTED_AUDIO_RELAY_STREAM_PATH}/7`,
                    },
                    API
                )
            ).toStrictEqual(UNAVAILABLE);
            expect(
                readOpenResult(
                    {
                        ok: true,
                        token: 'tok',
                        url: `${HOSTED_AUDIO_RELAY_STREAM_PATH}/other`,
                    },
                    API
                )
            ).toStrictEqual(UNAVAILABLE);
        });

        it.each([
            'invalid-url',
            'unavailable',
            'no-audio',
            'unsupported-video',
        ])('keeps the refusal %s', (reason) => {
            expect(readOpenResult({ ok: false, reason }, API)).toStrictEqual({
                ok: false,
                reason,
            });
        });

        it('reads any other refusal, or one without ok: false, as unavailable', () => {
            expect(
                readOpenResult({ ok: false, reason: 'busy' }, API)
            ).toStrictEqual(UNAVAILABLE);
            expect(readOpenResult({ reason: 'no-audio' }, API)).toStrictEqual(
                UNAVAILABLE
            );
            expect(
                readOpenResult(
                    {
                        ok: true,
                        token: 'tok',
                        url: '/elsewhere',
                        reason: 'no-audio',
                    },
                    API
                )
            ).toStrictEqual(UNAVAILABLE);
        });
    });

    describe('readFilmTracks', () => {
        it('reads the film sounds', () => {
            expect(
                readFilmTracks({
                    audioTracks: [{ index: 0, language: 'fre', title: 'VFF' }],
                })
            ).toStrictEqual({
                audioTracks: [{ index: 0, language: 'fre', title: 'VFF' }],
            });
        });

        it('reads null, nothing or a list that cannot be read as no sounds', () => {
            expect(readFilmTracks(null)).toBeNull();
            expect(readFilmTracks(undefined)).toBeNull();
            expect(readFilmTracks({ audioTracks: 'fre' })).toBeNull();
        });

        it('3R-TEL-SOUS-TITRES-EMBLEE-F5: reads the film subtitles with its sounds, none read included', () => {
            const sounds = [{ index: 0, language: 'fre', title: 'VFF' }];
            expect(
                readFilmTracks({
                    audioTracks: sounds,
                    subtitleTracks: [FRE_SUB, ENG_SUB],
                })
            ).toStrictEqual({
                audioTracks: sounds,
                subtitleTracks: [FRE_SUB, ENG_SUB],
            });
            expect(
                readFilmTracks({ audioTracks: sounds, subtitleTracks: [] })
            ).toStrictEqual({ audioTracks: sounds, subtitleTracks: [] });
            // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: only picture ones —
            // `true`, and a list that names none; else as before.
            expect(
                readFilmTracks({
                    audioTracks: sounds,
                    subtitleTracks: [],
                    pictureSubtitlesOnly: true,
                })
            ).toStrictEqual({
                audioTracks: sounds,
                subtitleTracks: [],
                pictureSubtitlesOnly: true,
            });
            expect(
                readFilmTracks({
                    audioTracks: sounds,
                    subtitleTracks: [],
                    pictureSubtitlesOnly: 'yes',
                })
            ).toStrictEqual({ audioTracks: sounds, subtitleTracks: [] });
            expect(
                readFilmTracks({
                    audioTracks: sounds,
                    subtitleTracks: [FRE_SUB],
                    pictureSubtitlesOnly: true,
                })
            ).toStrictEqual({ audioTracks: sounds, subtitleTracks: [FRE_SUB] });
            expect(
                readFilmTracks({
                    audioTracks: sounds,
                    pictureSubtitlesOnly: true,
                })
            ).toStrictEqual({ audioTracks: sounds });
        });

        it('3R-TEL-SOUS-TITRES-EMBLEE-F5: keeps the sounds when the subtitles cannot be read — unread, not none', () => {
            const sounds = [{ index: 0, language: 'fre', title: 'VFF' }];
            expect(
                readFilmTracks({
                    audioTracks: sounds,
                    subtitleTracks: [FRE_SUB, { index: -1 }],
                })
            ).toStrictEqual({ audioTracks: sounds });
            expect(
                readFilmTracks({
                    audioTracks: 'fre',
                    subtitleTracks: [FRE_SUB],
                })
            ).toBeNull();
        });
    });

    describe('readSubtitleTracks (3R-TEL-SOUS-TITRES-EMBLEE-F5)', () => {
        it('reads each track as the server gives it, any index place, an empty list as none', () => {
            expect(readSubtitleTracks([FRE_SUB, ENG_SUB])).toStrictEqual([
                FRE_SUB,
                ENG_SUB,
            ]);
            expect(readSubtitleTracks([])).toStrictEqual([]);
            // Only its own fields are kept; idea 17: a picture's two kinds.
            expect(
                readSubtitleTracks([
                    { ...FRE_SUB, codec: 'subrip', picture: 'xsub' },
                    { ...FRE_SUB, picture: 'bluray' },
                    { ...FRE_SUB, picture: 'dvd' },
                ])
            ).toStrictEqual([
                FRE_SUB,
                { ...FRE_SUB, picture: 'bluray' },
                { ...FRE_SUB, picture: 'dvd' },
            ]);
        });

        it('keeps sixteen tracks, and trusts none past them', () => {
            const many = Array.from({ length: 17 }, (_, index) => ({
                index,
                language: 'fre',
                title: '',
            }));
            expect(readSubtitleTracks(many.slice(0, 16))).toHaveLength(16);
            expect(readSubtitleTracks(many)).toBeNull();
        });

        it.each([
            ['not a list', 'fre'],
            ['null', null],
            ['an entry that is not an object', [FRE_SUB, 'eng']],
            ['an entry null', [null]],
            ['an index written as text', [{ ...FRE_SUB, index: '0' }]],
            ['an index with a fraction', [{ ...FRE_SUB, index: 1.5 }]],
            ['an index below zero', [{ ...FRE_SUB, index: -1 }]],
            ['a language that is not text', [{ ...FRE_SUB, language: 7 }]],
            ['a title missing', [{ index: 0, language: 'fre' }]],
        ])('trusts none for %s', (_label, value) => {
            expect(readSubtitleTracks(value)).toBeNull();
        });
    });

    describe('readOpenResult, its subtitles (3R-TEL-SOUS-TITRES-EMBLEE-F5)', () => {
        it('gives the film subtitles the PC read at the opening, none read included', () => {
            expect(
                readOpenResult(
                    {
                        ok: true,
                        token: 'tok',
                        url: STREAM,
                        subtitleTracks: [ENG_SUB],
                    },
                    API
                )
            ).toStrictEqual({
                ok: true,
                token: 'tok',
                url: `${API}${STREAM}`,
                subtitleTracks: [ENG_SUB],
            });
            expect(
                readOpenResult(
                    { ok: true, token: 'tok', url: STREAM, subtitleTracks: [] },
                    API
                )
            ).toStrictEqual({
                ok: true,
                token: 'tok',
                url: `${API}${STREAM}`,
                subtitleTracks: [],
            });
            // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4
            expect(
                readOpenResult(
                    {
                        ok: true,
                        token: 'tok',
                        url: STREAM,
                        subtitleTracks: [],
                        pictureSubtitlesOnly: true,
                    },
                    API
                )
            ).toStrictEqual({
                ok: true,
                token: 'tok',
                url: `${API}${STREAM}`,
                subtitleTracks: [],
                pictureSubtitlesOnly: true,
            });
        });

        it('leaves them out when they cannot be read, the relay still open', () => {
            expect(
                readOpenResult(
                    {
                        ok: true,
                        token: 'tok',
                        url: STREAM,
                        subtitleTracks: [{ index: 'x' }],
                    },
                    API
                )
            ).toStrictEqual({ ok: true, token: 'tok', url: `${API}${STREAM}` });
        });
    });
});
