import { Injectable, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { contentLanguageRevision } from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { PLAYER_SOUNDS_HEARD, type PlayerTrack } from '../player-controls';
import { provideWebPlayerSoundsHeard } from './web-player-sounds-heard';

@Injectable()
class FakeView {
    readonly playback = signal<ResolvedPortalPlayback | null>(null);
}

const FILM: ResolvedPortalPlayback = {
    streamUrl: 'http://synthetic.example/movie/42.mkv',
    title: 'NL - Synthetic Amélie (2021)',
    contentInfo: {
        playlistId: 'p1',
        contentXtreamId: 42,
        contentType: 'vod',
    },
};
const EPISODE: ResolvedPortalPlayback = {
    streamUrl: 'http://synthetic.example/series/900.mkv',
    title: 'S01E01',
    contentInfo: {
        playlistId: 'p1',
        contentXtreamId: 900,
        contentType: 'episode',
        seriesXtreamId: 7,
    },
};
const SOUNDS: PlayerTrack[] = [
    { id: 0, label: 'Anglais', selected: true, language: 'en' },
    { id: 1, label: 'VFQ', selected: false },
];

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

// Hugo, 20 Dec 2026 at 01:25: « fait tout ton plan pour les pistes audios ».
describe('WebPlayerSoundsHeard', () => {
    const note = jest.fn();

    function open(playback: ResolvedPortalPlayback | null) {
        TestBed.configureTestingModule({
            providers: [FakeView, provideWebPlayerSoundsHeard(() => FakeView)],
        });
        const view = TestBed.inject(FakeView);
        view.playback.set(playback);
        return { view, sounds: TestBed.inject(PLAYER_SOUNDS_HEARD) };
    }

    beforeEach(() => {
        note.mockReset().mockResolvedValue(true);
        (window as { electron?: unknown }).electron = {
            dbNoteSoundTracks: note,
        };
    });

    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it('tells the database the sounds of the film, as a list that may miss some', () => {
        const { sounds } = open(FILM);
        sounds.begin()?.(SOUNDS);
        expect(note.mock.calls).toEqual([
            [
                {
                    playlistId: 'p1',
                    type: 'movie',
                    xtreamId: 42,
                    tracks: [
                        { language: 'en', title: 'Anglais' },
                        { language: undefined, title: 'VFQ' },
                    ],
                    complete: false,
                },
            ],
        ]);
    });

    it('says the series of an episode, never the episode', () => {
        const { sounds } = open(EPISODE);
        sounds.begin()?.(SOUNDS);
        expect(note.mock.calls[0][0]).toMatchObject({
            type: 'series',
            xtreamId: 7,
        });
    });

    // « Changer de source tout seul » for the series (Hugo, 31 Dec 2026).
    it('says the copy whose file plays, never the series he opened', () => {
        const { sounds } = open({
            ...EPISODE,
            readFrom: {
                playlistId: 'p2',
                contentXtreamId: 70,
                contentType: 'episode',
                seriesXtreamId: 77,
            },
        });
        sounds.begin()?.(SOUNDS);
        expect(note.mock.calls[0][0]).toMatchObject({
            playlistId: 'p2',
            type: 'series',
            xtreamId: 77,
        });
    });

    it('keeps the title its controls play when the next one is asked', () => {
        const { view, sounds } = open(FILM);
        const tell = sounds.begin();
        view.playback.set(EPISODE);
        tell?.(SOUNDS);
        expect(note.mock.calls[0][0]).toMatchObject({ xtreamId: 42 });
    });

    it.each([
        ['nothing', null],
        ['a channel', { ...FILM, isLive: true }],
        ['a catch-up, with no title', { ...FILM, contentInfo: undefined }],
        [
            'an episode without its series',
            {
                ...EPISODE,
                contentInfo: {
                    playlistId: 'p1',
                    contentXtreamId: 900,
                    contentType: 'episode' as const,
                },
            },
        ],
    ])('follows nothing for %s', (_, playback) => {
        expect(open(playback).sounds.begin()).toBeNull();
    });

    it('follows nothing on the phone, without the desktop database', () => {
        delete (window as { electron?: unknown }).electron;
        expect(open(FILM).sounds.begin()).toBeNull();
    });

    it('has the lists follow when the player closes, never while it plays', async () => {
        const { sounds } = open(FILM);
        const before = contentLanguageRevision();
        sounds.begin()?.(SOUNDS);
        await settled();
        expect(contentLanguageRevision()).toBe(before);
        TestBed.resetTestingModule();
        await settled();
        expect(contentLanguageRevision()).toBe(before + 1);
    });

    it('leaves the lists alone when nothing shown changed, or nothing was written', async () => {
        const before = contentLanguageRevision();
        note.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('x'));
        const { sounds } = open(FILM);
        const tell = sounds.begin();
        tell?.(SOUNDS);
        tell?.(SOUNDS.slice(0, 1));
        await settled();
        TestBed.resetTestingModule();
        await settled();
        expect(contentLanguageRevision()).toBe(before);
    });
});
