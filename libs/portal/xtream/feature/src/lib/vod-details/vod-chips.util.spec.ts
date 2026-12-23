import {
    fileExtensionChipLabel,
    vodFileBytes,
    vodLengthSeconds,
} from './vod-chips.util';

// Window 5, 22 Nov 2026: get_vod_info of twelve recent films of Hugo's
// provider, read by the app — the sheet showed none of their lengths.
describe('vodLengthSeconds', () => {
    it('reads a movie length the provider sends as text, or as minutes in seconds', () => {
        // « Bury the Devil »: the seconds as text.
        expect(
            vodLengthSeconds({
                duration_secs: '5040',
                duration: '01:24:00',
                episode_run_time: 84,
            })
        ).toBe(5040);
        // « Un bon avocat »: its minutes in `duration_secs`, its clock right.
        expect(
            vodLengthSeconds({
                duration_secs: '121',
                duration: '02:01:00',
                episode_run_time: 121,
            })
        ).toBe(7260);
        // Nothing from the provider: TMDB's runtime, merged in minutes.
        expect(
            vodLengthSeconds({
                duration_secs: '0',
                duration: '00:00:00',
                episode_run_time: 132,
            })
        ).toBe(7920);
        // A number, as IPTVnator's own fixtures send it.
        expect(vodLengthSeconds({ duration_secs: 6840 })).toBe(6840);
        expect(vodLengthSeconds({ duration: '45 min' })).toBe(2700);
    });

    it('keeps a real short film, and tells nothing when nothing is known', () => {
        expect(
            vodLengthSeconds({
                duration_secs: '300',
                duration: '00:05:00',
                episode_run_time: 5,
            })
        ).toBe(300);
        expect(
            vodLengthSeconds({
                duration_secs: 'N/A',
                duration: '',
                episode_run_time: null,
            })
        ).toBe(0);
        expect(vodLengthSeconds(null)).toBe(0);
    });
});

// Idea 133: « Télécharger · environ 4,1 Go ».
describe('vodFileBytes', () => {
    it('weighs a film as its real file, its minutes sent as seconds', () => {
        // Hugo's provider, 23 Dec 2026: this film's file is 4.103 GB.
        expect(
            vodFileBytes({
                bitrate: 3594,
                duration_secs: '164',
                duration: '02:43:26',
            })
        ).toBe(4_405_345_500);
    });

    it('says nothing without a bitrate, nor with a length that is not the file’s', () => {
        const duration = '02:43:26';
        expect(vodFileBytes({ duration })).toBeNull();
        expect(vodFileBytes({ bitrate: 3594, duration_secs: 164 })).toBeNull();
        // TMDB's length: perhaps another cut of the film.
        expect(
            vodFileBytes({ bitrate: 3594, episode_run_time: 163 })
        ).toBeNull();
        expect(vodFileBytes(null)).toBeNull();
    });
});

// The old Aurora's chips under a movie's title (notes/ecrans-ancien/
// fiche-film.md:142-164, 360-414): « ★ 7.4 », « 1 h 52 », « .mkv ».
describe('vod chips', () => {
    it('shows the file extension with its dot', () => {
        expect(fileExtensionChipLabel('mkv')).toBe('.mkv');
        expect(fileExtensionChipLabel(' .mp4 ')).toBe('.mp4');
        expect(fileExtensionChipLabel('')).toBeNull();
        expect(fileExtensionChipLabel(null)).toBeNull();
        // Not a file extension: a path or a sentence never becomes a chip.
        expect(fileExtensionChipLabel('video/x-matroska')).toBeNull();
        expect(fileExtensionChipLabel('not known')).toBeNull();
    });
});
