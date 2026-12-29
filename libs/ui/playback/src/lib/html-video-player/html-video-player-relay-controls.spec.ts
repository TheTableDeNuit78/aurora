import type {
    PlayerFilmSubtitlesState,
    PlayerTrack,
} from '../player-controls/player-controls.model';
import type { HtmlVideoAudioRelay } from './html-video-audio-relay';
import { htmlVideoRelayControls } from './html-video-player-relay-controls';

/** What `htmlVideoRelayControls` reaches of the relay, and nothing more. */
type RelayReached = Pick<
    HtmlVideoAudioRelay,
    | 'timeline'
    | 'seek'
    | 'filmSubtitlesState'
    | 'relayForSubtitles'
    | 'setFilmSubtitleDelay'
    | 'isFilmSubtitleShowing'
> & {
    readonly stream: Pick<
        HtmlVideoAudioRelay['stream'],
        'restarting' | 'restartPlays' | 'toggleRestartPlay'
    >;
    readonly filmAudio: Pick<
        HtmlVideoAudioRelay['filmAudio'],
        'menu' | 'select' | 'list' | 'subtitleLines'
    >;
    readonly filmSubtitles: Pick<
        HtmlVideoAudioRelay['filmSubtitles'],
        'setDialogueOnly'
    >;
};

/** 3R-TEL-SOUS-TITRES-EMBLEE-F5: the film subtitles the PC named, before any relay. */
const LINES: PlayerTrack[] = [
    { id: 2, label: 'Français', selected: false },
    { id: 5, label: 'Anglais · SDH', selected: false },
];

const SOUNDS: PlayerTrack[] = [
    { id: 0, label: 'VFF', selected: true },
    { id: 1, label: 'English', selected: false },
];

function fakeRelay(
    options: {
        timeline?: { offsetSeconds: number; durationSeconds: number } | null;
        seeks?: boolean;
        state?: PlayerFilmSubtitlesState | null;
        showing?: boolean;
    } = {}
) {
    const fake = {
        timeline: jest.fn<ReturnType<HtmlVideoAudioRelay['timeline']>, []>(
            () => options.timeline ?? null
        ),
        seek: jest.fn<boolean, [number]>(() => options.seeks ?? true),
        filmSubtitlesState: jest.fn<PlayerFilmSubtitlesState | null, []>(
            () => options.state ?? null
        ),
        relayForSubtitles: jest.fn<void, [(number | null)?]>(),
        setFilmSubtitleDelay: jest.fn<void, [number]>(),
        isFilmSubtitleShowing: jest.fn<boolean, []>(
            () => options.showing ?? false
        ),
        stream: {
            restarting: jest.fn<boolean, []>(() => true),
            restartPlays: jest.fn<boolean, []>(() => false),
            toggleRestartPlay: jest.fn<void, []>(),
        },
        filmAudio: {
            menu: jest.fn<PlayerTrack[], []>(() => SOUNDS),
            select: jest.fn<void, [number]>(),
            list: jest.fn<void, []>(),
            subtitleLines: jest.fn<PlayerTrack[], []>(() => LINES),
        },
        filmSubtitles: { setDialogueOnly: jest.fn<void, [boolean]>() },
    } satisfies RelayReached;
    return fake;
}

/** The controls over one relay; `made` false: none exists yet. */
function controlsOver(
    fake: ReturnType<typeof fakeRelay>,
    made = true,
    phone?: Parameters<typeof htmlVideoRelayControls>[3]
) {
    const relay = fake as unknown as HtmlVideoAudioRelay;
    const make = jest.fn<HtmlVideoAudioRelay, []>(() => relay);
    const existing = jest.fn<HtmlVideoAudioRelay | null, []>(() =>
        made ? relay : null
    );
    const announceJump = jest.fn<void, []>();
    const controls = htmlVideoRelayControls(
        make,
        existing,
        announceJump,
        phone
    );
    return { controls, make, existing, announceJump };
}

describe('htmlVideoRelayControls — the relay as the shared controls reach it', () => {
    it('has no timeline while the relay plays nothing', () => {
        const { controls } = controlsOver(fakeRelay());
        expect(controls.timeline?.()).toBeNull();
    });

    it('gives the relayed timeline, its restart and its jumps', () => {
        const fake = fakeRelay({
            timeline: { offsetSeconds: 600, durationSeconds: 5400 },
        });
        const { controls, announceJump } = controlsOver(fake);
        const timeline = controls.timeline?.();
        expect(timeline).toEqual(
            expect.objectContaining({
                offsetSeconds: 600,
                durationSeconds: 5400,
                restarting: true,
                restartPlays: false,
            })
        );

        timeline?.seek?.(1200);
        expect(fake.seek).toHaveBeenCalledWith(1200, undefined, undefined);
        expect(announceJump).toHaveBeenCalledTimes(1);
        timeline?.seek?.(1200, true);
        expect(fake.seek).toHaveBeenLastCalledWith(1200, undefined, true);

        timeline?.toggleRestartPlay?.();
        expect(fake.stream.toggleRestartPlay).toHaveBeenCalledTimes(1);
    });

    it('announces no jump the relay did not take', () => {
        const fake = fakeRelay({
            timeline: { offsetSeconds: 0, durationSeconds: 5400 },
            seeks: false,
        });
        const { controls, announceJump } = controlsOver(fake);
        controls.timeline?.()?.seek?.(1200);
        expect(fake.seek).toHaveBeenCalledWith(1200, undefined, undefined);
        expect(announceJump).not.toHaveBeenCalled();
    });

    it('reads the film subtitles of the relay there, without making one', () => {
        const fake = fakeRelay({ state: 'offer', showing: true });
        const { controls, make } = controlsOver(fake);
        const subtitles = controls.filmSubtitles;
        expect(subtitles?.state()).toBe('offer');
        expect(subtitles?.isShowing?.()).toBe(true);
        subtitles?.setDelay?.(2.5);
        expect(fake.setFilmSubtitleDelay).toHaveBeenCalledWith(2.5);
        subtitles?.setDialogueOnly?.(true);
        expect(fake.filmSubtitles.setDialogueOnly).toHaveBeenCalledWith(true);
        expect(make).not.toHaveBeenCalled();
    });

    it('says the film subtitles hidden when the relay shows none', () => {
        const { controls } = controlsOver(fakeRelay({ showing: false }));
        expect(controls.filmSubtitles?.isShowing?.()).toBe(false);
    });

    it('reads nothing and breaks nothing before any relay is made', () => {
        const fake = fakeRelay({ state: 'offer', showing: true });
        const { controls, make } = controlsOver(fake, false);
        expect(controls.filmSubtitles?.state()).toBeNull();
        expect(controls.filmSubtitles?.isShowing?.()).toBe(false);
        expect(() => controls.filmSubtitles?.setDelay?.(1)).not.toThrow();
        expect(() =>
            controls.filmSubtitles?.setDialogueOnly?.(true)
        ).not.toThrow();
        expect(fake.setFilmSubtitleDelay).not.toHaveBeenCalled();
        expect(controls.filmAudio?.tracks()).toEqual([]);
        expect(fake.filmAudio.menu).not.toHaveBeenCalled();
        expect(make).not.toHaveBeenCalled();
    });

    it('makes the relay to load the film subtitles', () => {
        const fake = fakeRelay();
        const { controls, make } = controlsOver(fake, false);
        controls.filmSubtitles?.load();
        expect(make).toHaveBeenCalledTimes(1);
        expect(fake.relayForSubtitles).toHaveBeenCalledTimes(1);
    });

    it('gives the sounds the PC read, and passes a choice and a listing on', () => {
        const fake = fakeRelay();
        const { controls, make } = controlsOver(fake);
        expect(controls.filmAudio?.tracks()).toEqual(SOUNDS);
        expect(make).not.toHaveBeenCalled();

        controls.filmAudio?.select(1);
        expect(fake.filmAudio.select).toHaveBeenCalledWith(1);
        controls.filmAudio?.list();
        expect(fake.filmAudio.list).toHaveBeenCalledTimes(1);
        expect(make).toHaveBeenCalledTimes(2);
    });

    it('gives the sounds the phone app said of its film before the PC’s, the choice with them', () => {
        let said: PlayerTrack[] = [
            { id: 0, label: 'Anglais', selected: false },
            { id: 1, label: 'Français', selected: true },
        ];
        const phone = { menu: () => said, select: jest.fn() };
        const fake = fakeRelay();
        const { controls, make } = controlsOver(fake, true, phone);
        expect(controls.filmAudio?.tracks()).toBe(said);
        controls.filmAudio?.select(0);
        expect(phone.select).toHaveBeenCalledWith(0);
        expect(make).not.toHaveBeenCalled();

        said = [];
        expect(controls.filmAudio?.tracks()).toEqual(SOUNDS);
        controls.filmAudio?.select(1);
        expect(fake.filmAudio.select).toHaveBeenCalledWith(1);
        expect(phone.select).toHaveBeenCalledTimes(1);
    });

    it('3R-TEL-SOUS-TITRES-EMBLEE-F5: gives ⚙ the film subtitle lines, none before any relay', () => {
        const fake = fakeRelay();
        const { controls, make } = controlsOver(fake);
        expect(controls.filmSubtitles?.lines?.()).toEqual(LINES);
        expect(make).not.toHaveBeenCalled();

        const none = fakeRelay();
        const before = controlsOver(none, false);
        expect(before.controls.filmSubtitles?.lines?.()).toEqual([]);
        expect(none.filmAudio.subtitleLines).not.toHaveBeenCalled();
        expect(before.make).not.toHaveBeenCalled();
    });

    it('3R-TEL-SOUS-TITRES-EMBLEE-F5: makes the relay for the line chosen, its film index passed on', () => {
        const fake = fakeRelay();
        const { controls, make } = controlsOver(fake, false);
        controls.filmSubtitles?.choose?.(5);
        expect(make).toHaveBeenCalledTimes(1);
        expect(fake.relayForSubtitles).toHaveBeenCalledWith(5);
    });
});
