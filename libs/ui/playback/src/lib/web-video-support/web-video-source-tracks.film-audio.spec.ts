import type { PlayerTrack } from '../player-controls/player-controls.model';
import type { NativeAudioTrackLike } from './web-video-native-audio-tracks';
import { WebVideoSourceTracks } from './web-video-source-tracks';

/**
 * C416 A: Chrome on a phone lists no sound track of the film; the menu then
 * shows the ones the PC read, and a choice goes to the PC's relay. Where the
 * element lists its own (the PC, or a phone that does), they stay the menu.
 */

const FILM_LINES: PlayerTrack[] = [
    { id: 0, label: 'French', selected: true, language: 'fre' },
    { id: 1, label: 'English', selected: false, language: 'eng' },
];

function videoWith(own?: NativeAudioTrackLike[]): HTMLVideoElement {
    return {
        audioTracks: own,
        textTracks: {
            length: 0,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        },
        ownerDocument: document,
    } as unknown as HTMLVideoElement;
}

function tracksFor(video: HTMLVideoElement) {
    const filmAudio = {
        tracks: jest.fn(() => FILM_LINES),
        select: jest.fn(),
    };
    const tracks = new WebVideoSourceTracks({
        video,
        showCaptions: () => false,
        filmAudio,
    });
    tracks.setSource({ kind: 'native' });
    return { tracks, filmAudio };
}

describe('WebVideoSourceTracks — the film sounds read by the PC (C416 A)', () => {
    it('lists them and passes the choice on where the element lists none', () => {
        const { tracks, filmAudio } = tracksFor(videoWith());
        expect(tracks.getAudioTracks()).toEqual(FILM_LINES);
        tracks.setAudioTrack(1);
        expect(filmAudio.select).toHaveBeenCalledWith(1);
        tracks.destroy();
    });

    it('keeps the element own sounds where it lists them', () => {
        const french = { enabled: true, language: 'fre', label: '' };
        const english = { enabled: false, language: 'eng', label: '' };
        const { tracks, filmAudio } = tracksFor(videoWith([french, english]));
        expect(tracks.getAudioTracks().map((track) => track.id)).toEqual([
            0, 1,
        ]);
        expect(filmAudio.tracks).not.toHaveBeenCalled();
        tracks.setAudioTrack(1);
        expect(filmAudio.select).not.toHaveBeenCalled();
        expect(english.enabled).toBe(true);
        expect(french.enabled).toBe(false);
        tracks.destroy();
    });

    it('lists nothing and passes nothing on without a source', () => {
        const { tracks, filmAudio } = tracksFor(videoWith());
        tracks.clearSource();
        expect(tracks.getAudioTracks()).toEqual([]);
        tracks.setAudioTrack(1);
        expect(filmAudio.select).not.toHaveBeenCalled();
        tracks.destroy();
    });

    it('lists nothing and breaks nothing for a player that reads no film sounds', () => {
        // The PC's own player and the hosted pages without a relay.
        const tracks = new WebVideoSourceTracks({
            video: videoWith(),
            showCaptions: () => false,
        });
        tracks.setSource({ kind: 'native' });
        expect(tracks.getAudioTracks()).toEqual([]);
        expect(() => tracks.setAudioTrack(1)).not.toThrow();
        tracks.destroy();
    });
});
