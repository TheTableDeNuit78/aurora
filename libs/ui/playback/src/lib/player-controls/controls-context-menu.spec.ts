import { contextMenuGroups } from './controls-context-menu';
import { ControlsMenuSelection } from './controls-menu-selection';
import { getSettingsGroupAvailability } from './controls-settings-groups';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import type {
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
} from './player-controls.model';

// Idea 34: « langue, sous-titres, vitesse, format […] les mêmes choix que la
// roue ».
describe('contextMenuGroups', () => {
    const ran: string[] = [];
    const commands = new Proxy({} as PlayerControlsCommands, {
        get:
            (_, name) =>
            (...values: unknown[]) =>
                ran.push([String(name), ...values].join(' ')),
    });
    const selection = new ControlsMenuSelection({
        commands: () => commands,
        revealSticky: () => undefined,
    });

    const groupsOf = (
        can: Partial<PlayerControlsCapabilities>,
        now: Partial<PlayerControlsState> = {}
    ) => {
        const capabilities = { ...DEFAULT_PLAYER_CAPABILITIES, ...can };
        const state = { ...createEmptyControlsState(), ...now };
        return contextMenuGroups({
            groups: getSettingsGroupAvailability(capabilities, state),
            capabilities,
            state,
            selection,
        });
    };
    /** « AUDIO_TRACKS (VFF) : VFF*, VO » : its choice in use, then them all. */
    const said = (groups: ReturnType<typeof groupsOf>) =>
        groups.map(({ labelKey, current, choices }) => {
            const word = (choice: (typeof choices)[number] | null) =>
                choice?.labelKey?.split('.').pop() ?? choice?.label ?? '–';
            const all = choices.map(
                (choice) =>
                    word(choice) +
                    (choice.checked === null ? `[${choice.icon}]` : '') +
                    (choice.checked ? '*' : '') +
                    (choice.disabled ? ' (off)' : '')
            );
            return `${labelKey.split('.').pop()} (${word(current)}) : ${all.join(', ')}`;
        });

    beforeEach(() => ran.splice(0));

    it('lists the choices of ⚙ in the order of the idea, each beside the one in use', () => {
        const groups = groupsOf(
            {
                audioTracks: true,
                subtitles: true,
                externalSubtitles: true,
                qualityLevels: true,
                playbackSpeed: true,
                aspectRatio: true,
            },
            {
                audioTracks: [
                    { id: 1, label: 'VFF', selected: true },
                    { id: 2, label: 'VO', selected: false },
                ],
                subtitleTracks: [{ id: 5, label: 'Français', selected: true }],
                subtitlesEnabled: true,
                qualityLevels: [
                    { id: 0, label: '720p', selected: false },
                    { id: 1, label: '1080p', selected: false },
                ],
                qualityAutoEnabled: true,
                playbackSpeed: 1.5,
                speedPresets: [
                    { value: 1, label: '1×' },
                    { value: 1.5, label: '1.5×' },
                ],
                aspectRatio: 'cover',
                aspectPresets: [
                    { value: 'no', label: 'Whole' },
                    { value: 'cover', label: 'Filled' },
                    { value: '16:9', label: '16:9' },
                ],
            }
        );

        expect(said(groups)).toEqual([
            'AUDIO_TRACKS (VFF) : VFF*, VO',
            'SUBTITLES (Français) : SUBTITLES_OFF, Français*, LOAD_SUBTITLE_FILE[upload_file]',
            'QUALITY (QUALITY_AUTO) : QUALITY_AUTO*, 720p, 1080p',
            'PLAYBACK_SPEED (1.5×) : 1×, 1.5×*',
            'ASPECT_RATIO (ASPECT_FILLED) : ASPECT_DEFAULT, ASPECT_FILLED*, 16:9',
        ]);

        // Each does what the same choice of ⚙ does.
        groups.forEach(({ choices }) => choices.forEach(({ run }) => run()));
        expect(ran).toEqual([
            'setAudioTrack 1',
            'setAudioTrack 2',
            'setSubtitleTrack -1',
            'setSubtitleTrack 5',
            'addExternalSubtitleFile',
            'setQualityLevel -1',
            'setQualityLevel 0',
            'setQualityLevel 1',
            'setPlaybackSpeed 1',
            'setPlaybackSpeed 1.5',
            'setAspectRatio no',
            'setAspectRatio cover',
            'setAspectRatio 16:9',
        ]);
    });

    it.each<
        [
            string,
            Partial<PlayerControlsCapabilities>,
            Partial<PlayerControlsState>,
            string[],
        ]
    >([
        [
            'one sound, no subtitles',
            { audioTracks: true, subtitles: true },
            { audioTracks: [{ id: 1, label: 'VFF', selected: true }] },
            [],
        ],
        [
            'the subtitles off',
            { subtitles: true },
            { subtitleTracks: [{ id: 5, label: 'Français', selected: false }] },
            ['SUBTITLES (SUBTITLES_OFF) : SUBTITLES_OFF*, Français'],
        ],
        [
            'a file alone',
            { subtitles: true, externalSubtitles: true },
            {},
            ['SUBTITLES (–) : LOAD_SUBTITLE_FILE[upload_file]'],
        ],
        [
            "the film's, to ask for",
            {},
            { filmSubtitles: 'offer' },
            ['SUBTITLES (–) : FILM_SUBTITLES[subtitles]'],
        ],
        [
            "the film's, to ask for again",
            {},
            { filmSubtitles: 'failed' },
            ['SUBTITLES (–) : FILM_SUBTITLES[subtitles]'],
        ],
        [
            "the film's, being read",
            {},
            { filmSubtitles: 'loading' },
            ['SUBTITLES (–) : FILM_SUBTITLES_LOADING[subtitles] (off)'],
        ],
        // Only a word to read in ⚙: no line that opens on nothing.
        ['a film without any', {}, { filmSubtitles: 'none' }, []],
        ["the film's, in pictures", {}, { filmSubtitles: 'pictures' }, []],
    ])('%s', (_, can, now, lines) => {
        expect(said(groupsOf(can, now))).toEqual(lines);
    });

    it("asks for the film's own subtitles", () => {
        const [{ choices }] = groupsOf({}, { filmSubtitles: 'offer' });
        choices[0].run();
        expect(ran).toEqual(['loadFilmSubtitles']);
    });
});
