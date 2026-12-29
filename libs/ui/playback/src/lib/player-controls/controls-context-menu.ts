import type { ControlsMenuSelection } from './controls-menu-selection';
import type {
    SettingsGroup,
    SettingsGroupAvailability,
} from './controls-settings-groups';
import { pictureFormatLabelKey } from './picture-format';
import {
    AUTO_QUALITY_LEVEL_ID,
    type PlayerControlsCapabilities,
    type PlayerControlsState,
    type PlayerTrack,
} from './player-controls.model';

/** One line of a group: a choice, or something to do. */
export interface ContextMenuChoice {
    readonly id: string;
    /** The word to translate; null: `label` is the word (« VFF », « 16:9 »). */
    readonly labelKey: string | null;
    readonly label: string;
    /** Idea 17: subtitles that are pictures; ⚙ says it beside their name. */
    readonly picture?: boolean;
    /** Null: not a choice, something to do, under its own icon. */
    readonly checked: boolean | null;
    readonly icon: string;
    readonly disabled: boolean;
    readonly run: () => void;
}

/** A line of the menu that opens its choices beside it. */
export interface ContextMenuGroup {
    readonly id: SettingsGroup;
    readonly icon: string;
    readonly labelKey: string;
    readonly choices: readonly ContextMenuChoice[];
    /** The choice in use, said beside the group's name. */
    readonly current: ContextMenuChoice | null;
}

export interface ContextMenuControls {
    /** What the engine and the stream offer: the groups of ⚙. */
    readonly groups: SettingsGroupAvailability;
    readonly capabilities: PlayerControlsCapabilities;
    readonly state: PlayerControlsState;
    readonly selection: ControlsMenuSelection;
}

const WORDS = 'EMBEDDED_MPV.PLAYER.';

/** The groups in the order of idea 34, which puts the sound first. */
const GROUPS: ReadonlyArray<{
    id: SettingsGroup;
    icon: string;
    labelKey: string;
    choices: (controls: ContextMenuControls) => ContextMenuChoice[];
}> = [
    {
        id: 'audio',
        icon: 'graphic_eq',
        labelKey: `${WORDS}AUDIO_TRACKS`,
        choices: ({ state, selection }) =>
            tracks(state.audioTracks, (id) => selection.audioTrack(id)),
    },
    {
        id: 'subtitles',
        icon: 'subtitles',
        labelKey: `${WORDS}SUBTITLES`,
        choices: subtitleChoices,
    },
    {
        id: 'quality',
        icon: 'tune',
        labelKey: `${WORDS}QUALITY`,
        choices: ({ state, selection }) => [
            choice(
                'auto',
                { key: `${WORDS}QUALITY_AUTO` },
                state.qualityAutoEnabled,
                () => selection.qualityLevel(AUTO_QUALITY_LEVEL_ID)
            ),
            ...tracks(state.qualityLevels, (id) => selection.qualityLevel(id)),
        ],
    },
    {
        id: 'speed',
        icon: 'speed',
        labelKey: `${WORDS}PLAYBACK_SPEED`,
        choices: ({ state, selection }) =>
            state.speedPresets.map(({ value, label }) =>
                choice(
                    `${value}`,
                    { label },
                    value === state.playbackSpeed,
                    () => selection.speed(value)
                )
            ),
    },
    {
        id: 'aspect',
        icon: 'aspect_ratio',
        labelKey: `${WORDS}ASPECT_RATIO`,
        choices: ({ state, selection }) =>
            state.aspectPresets.map(({ value, label }) =>
                choice(
                    value,
                    { key: pictureFormatLabelKey(value), label },
                    value === state.aspectRatio,
                    () => selection.aspect(value)
                )
            ),
    },
];

/**
 * Idea 34: the choices of ⚙ as the right-click menu of the player lists them.
 * They run through the same `ControlsMenuSelection`, so that what is chosen
 * here is remembered per title as well. What ⚙ only says (« Ce film n'a pas
 * de sous-titres »), or shows to be judged on the picture (the subtitles'
 * delay, size and colour), stays there: a menu closes at the first click.
 */
export function contextMenuGroups(
    controls: ContextMenuControls
): ContextMenuGroup[] {
    return GROUPS.filter(({ id }) => controls.groups[id])
        .map(({ id, icon, labelKey, choices }) => {
            const all = choices(controls);
            return {
                id,
                icon,
                labelKey,
                choices: all,
                current: all.find(({ checked }) => checked) ?? null,
            };
        })
        .filter(({ choices }) => choices.length > 0);
}

/** The phone alone lists `filmSubtitleLines`, and it has no right-click. */
function subtitleChoices({
    capabilities,
    state,
    selection,
}: ContextMenuControls): ContextMenuChoice[] {
    const lines = tracks(state.subtitleTracks, (id) =>
        selection.subtitleTrack(id)
    );
    if (capabilities.subtitles && lines.length > 0) {
        lines.unshift(
            choice(
                'off',
                { key: `${WORDS}SUBTITLES_OFF` },
                !state.subtitlesEnabled,
                () => selection.subtitleTrack(-1)
            )
        );
    }
    const film = state.filmSubtitles;
    if (film === 'loading') {
        lines.push({
            ...action('film', 'FILM_SUBTITLES_LOADING', 'subtitles', () =>
                selection.filmSubtitles()
            ),
            disabled: true,
        });
    } else if (film === 'offer' || film === 'failed') {
        lines.push(
            action('film', 'FILM_SUBTITLES', 'subtitles', () =>
                selection.filmSubtitles()
            )
        );
    }
    if (capabilities.externalSubtitles) {
        lines.push(
            action('file', 'LOAD_SUBTITLE_FILE', 'upload_file', () =>
                selection.externalSubtitle()
            )
        );
    }
    return lines;
}

function tracks(
    list: readonly PlayerTrack[],
    choose: (id: number) => void
): ContextMenuChoice[] {
    return list.map(({ id, label, selected, picture }) => ({
        ...choice(`track-${id}`, { label }, selected, () => choose(id)),
        ...(picture ? { picture } : {}),
    }));
}

function choice(
    id: string,
    word: { key?: string | null; label?: string },
    checked: boolean,
    run: () => void
): ContextMenuChoice {
    return {
        id,
        labelKey: word.key ?? null,
        label: word.label ?? '',
        checked,
        icon: 'check',
        disabled: false,
        run,
    };
}

function action(
    id: string,
    word: string,
    icon: string,
    run: () => void
): ContextMenuChoice {
    return {
        id,
        labelKey: `${WORDS}${word}`,
        label: '',
        checked: null,
        icon,
        disabled: false,
        run,
    };
}
