import {
    SettingsSearchEntry,
    SettingsSearchResult,
    SettingsSearchService,
    SETTINGS_SEARCH_ENTRIES,
    SETTINGS_SECTION_DEFINITIONS,
    settingsSectionLabelKey,
} from '@iptvnator/workspace/shell/util/settings-search';
import {
    buildSettingsPaletteCommands,
    SETTINGS_PALETTE_RESULT_LIMIT,
} from './workspace-settings-commands';

const THEME: SettingsSearchEntry = {
    id: 'theme',
    section: 'general',
    labelKey: 'SETTINGS.THEME',
    keywords: ['dark'],
};
const PLAYER: SettingsSearchEntry = {
    id: 'video-player',
    section: 'playback',
    labelKey: 'SETTINGS.VIDEO_PLAYER_LABEL',
};
const SERVER = SETTINGS_SEARCH_ENTRIES.find(
    (entry) => entry.id === 'source-server'
) as SettingsSearchEntry;

/** The service's naming rule: the phone's names where they differ. */
function createSettingsSearch(
    entries: SettingsSearchEntry[] = [THEME, PLAYER],
    phone = false
) {
    return {
        entryLabelKey: jest.fn((entry: SettingsSearchEntry) =>
            phone ? (entry.phoneLabelKey ?? entry.labelKey) : entry.labelKey
        ),
        sectionLabelKey: jest.fn(
            (section: (typeof SETTINGS_SECTION_DEFINITIONS)[number]) =>
                settingsSectionLabelKey(section, !phone)
        ),
        visibleEntries: jest.fn(() => entries),
        search: jest.fn((): SettingsSearchResult[] => [
            {
                entry: PLAYER,
                section: SETTINGS_SECTION_DEFINITIONS[1],
                label: 'Video player',
                description: '',
                sectionLabel: 'Playback',
                score: 10,
            },
        ]),
        reveal: jest.fn(),
    };
}

describe('buildSettingsPaletteCommands', () => {
    const translate = (key: string) => `t(${key})`;

    it('resolves one settings-group command per visible row', () => {
        const settingsSearch = createSettingsSearch();

        const { commands } = buildSettingsPaletteCommands(
            settingsSearch as unknown as SettingsSearchService,
            translate
        );

        expect(commands).toEqual([
            expect.objectContaining({
                id: 'settings:theme',
                group: 'settings',
                icon: 'tune',
                label: 't(SETTINGS.THEME)',
                description: 't(SETTINGS.NAV_GENERAL)',
                keywords: ['dark'],
                visible: true,
                enabled: true,
            }),
            expect.objectContaining({
                id: 'settings:video-player',
                icon: 'play_circle',
                description: 't(SETTINGS.NAV_PLAYBACK)',
            }),
        ]);
    });

    // C395 c (Hugo, 7 déc. 2026 à 21:36, #2188) : the phone's ⚡ opens the
    // palette, so its rows carry the phone's names, like the settings page.
    it('names « Serveur » « Connexion au PC » on a phone held upright only', () => {
        const onPc = buildSettingsPaletteCommands(
            createSettingsSearch([SERVER]) as unknown as SettingsSearchService,
            translate
        ).commands[0];
        const onPhone = buildSettingsPaletteCommands(
            createSettingsSearch(
                [SERVER],
                true
            ) as unknown as SettingsSearchService,
            translate
        ).commands[0];

        expect(onPc).toEqual(
            expect.objectContaining({
                label: 't(SOURCE_SYNC.TITLE)',
                description: 't(SOURCE_SYNC.TITLE)',
            })
        );
        expect(onPhone).toEqual(
            expect.objectContaining({
                label: 't(SETTINGS.NAV_SERVER_PHONE)',
                description: 't(SETTINGS.NAV_SERVER_PHONE)',
            })
        );
    });

    it('reveals the row when a command runs', () => {
        const settingsSearch = createSettingsSearch();
        const { commands } = buildSettingsPaletteCommands(
            settingsSearch as unknown as SettingsSearchService,
            translate
        );

        commands[1].run({ query: 'player' });

        expect(settingsSearch.reveal).toHaveBeenCalledWith(PLAYER);
    });

    it('delegates ranking to the settings search with the palette cap', () => {
        const settingsSearch = createSettingsSearch();
        const { search } = buildSettingsPaletteCommands(
            settingsSearch as unknown as SettingsSearchService,
            translate
        );

        expect(search('player')).toEqual(['settings:video-player']);
        expect(settingsSearch.search).toHaveBeenCalledWith(
            'player',
            SETTINGS_PALETTE_RESULT_LIMIT
        );
    });
});
