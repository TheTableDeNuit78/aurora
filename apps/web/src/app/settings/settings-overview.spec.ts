import {
    buildSettingsOverview,
    SETTINGS_SECTION_ICONS,
    SETTINGS_SECTION_SUBTITLES,
    settingsCountKey,
    settingsPhoneIcon,
} from './settings-overview';
import { SettingsSection } from './settings.models';

/*
 * The settings open on their summary (notes/maquettes-validees/reglages.html,
 * frame 1, validated by Hugo on 17 Nov 2026 at 13:22): « 82 réglages en 10
 * sections · 4 changés », then one card per section with its icon, its size
 * and what was changed there.
 */
const SECTIONS: SettingsSection[] = [
    {
        id: 'general',
        label: 'SETTINGS.NAV_GENERAL',
        icon: 'tune',
        visible: true,
    },
    {
        id: 'appearance',
        label: 'SETTINGS.CARD_APPEARANCE',
        icon: 'palette',
        visible: true,
    },
    {
        id: 'playback',
        label: 'SETTINGS.NAV_PLAYBACK',
        icon: 'play_circle',
        visible: true,
    },
];

describe('buildSettingsOverview', () => {
    it('counts each section, the whole page and what differs from the defaults', () => {
        const overview = buildSettingsOverview(
            SECTIONS,
            { general: 7, appearance: 4, playback: 15 },
            ['showCoverTitles', 'coverSize', 'showCaptions', 'unmappedControl']
        );
        // The player choice has no row since the HTML5 player alone stays
        // (3R-LECTEURS-HTML5-SEUL-F5): a stored value that differs counts
        // nowhere — nor those gone from the form: the theme (Aurora alone,
        // C99 A), the MPV/VLC settings (3R-LECTEURS-P18F-2-3) and the hidden
        // double-click (C514 A).
        for (const hidden of [
            ['theme'],
            ['player', 'openStreamOnDoubleClick', 'mpvPlayerPath'],
            ['vlcPlayerArguments', 'vlcReuseInstance'],
        ]) {
            expect(
                buildSettingsOverview(
                    SECTIONS,
                    { general: 7, appearance: 4, playback: 15 },
                    hidden
                ).changed
            ).toBe(0);
        }

        expect(overview).toEqual({
            settings: 26,
            sections: 3,
            changed: 3,
            cards: [
                {
                    id: 'general',
                    label: 'SETTINGS.NAV_GENERAL',
                    icon: 'desktop_windows',
                    size: 7,
                    changed: 0,
                },
                {
                    id: 'appearance',
                    label: 'SETTINGS.CARD_APPEARANCE',
                    icon: 'palette',
                    size: 4,
                    changed: 2,
                },
                {
                    id: 'playback',
                    label: 'SETTINGS.NAV_PLAYBACK',
                    icon: 'play_circle',
                    size: 15,
                    changed: 1,
                },
            ],
        });
    });

    it('counts a nested group per leaf, like the save bar, and only shown sections', () => {
        const overview = buildSettingsOverview(
            [
                ...SECTIONS,
                {
                    id: 'dashboard',
                    label: 'SETTINGS.NAV_DASHBOARD',
                    icon: 'dashboard',
                    visible: true,
                },
            ],
            null,
            [
                'dashboardRails.xtreamRecentlyAdded',
                'dashboardRails.continueWatching',
                'language',
                // The EPG page is not offered here: its change counts nowhere.
                'epgOffsetMinutes',
            ]
        );

        expect(overview.changed).toBe(3);
        expect(overview.cards.map((card) => card.changed)).toEqual([
            1, 0, 0, 2,
        ]);
        // No sizes yet (the search index is not built): no « 0 réglages ».
        expect(overview.settings).toBe(0);
        expect(overview.cards.map((card) => card.size)).toEqual([0, 0, 0, 0]);
    });

    it('counts only values a row shows, as many as its « changé » chips (T20 R2c)', () => {
        const overview = buildSettingsOverview(
            [
                {
                    id: 'dashboard',
                    label: 'SETTINGS.NAV_DASHBOARD',
                    icon: 'dashboard',
                    visible: true,
                },
            ],
            null,
            [
                'dashboardRails.hero',
                // Stored, but its row left (HTML5 alone): no chip.
                'player',
            ]
        );

        expect(overview.changed).toBe(1);
        expect(overview.cards[0].changed).toBe(1);
    });

    // 4.54: the PC's choice, taken from the backup, for a row a phone hides.
    it('counts no change on a row this device does not draw', () => {
        const changed = (shown?: ReadonlySet<string>) =>
            buildSettingsOverview(
                SECTIONS,
                null,
                ['playerUpNextRail', 'showCaptions'],
                shown
            ).cards.map((card) => card.changed);

        expect(changed(new Set(['show-captions']))).toEqual([0, 0, 1]);
        expect(
            changed(new Set(['show-captions', 'player-up-next-rail']))
        ).toEqual([0, 0, 2]);
        expect(changed()).toEqual([0, 0, 2]);
    });

    it('draws every section of the app with the mock-up icon of its kind', () => {
        expect(SETTINGS_SECTION_ICONS).toEqual({
            general: 'desktop_windows',
            appearance: 'palette',
            playback: 'play_circle',
            epg: 'calendar_month',
            dashboard: 'dashboard',
            tmdb: 'loyalty',
            server: 'refresh',
            backup: 'storage',
            'phone-app': 'smartphone',
        });
        // A section the table does not know keeps its navigation icon.
        expect(
            buildSettingsOverview(
                [{ id: 'later', label: 'X', icon: 'tune', visible: true }],
                null,
                []
            ).cards[0].icon
        ).toBe('tune');
    });

    // The phone's summary groups its lines like the navigation (T-REGLAGES).
    it("carries the section's navigation group, none when it has none", () => {
        expect(
            buildSettingsOverview(
                [
                    {
                        id: 'tmdb',
                        label: 'SETTINGS.TMDB',
                        icon: 'x',
                        visible: true,
                        group: 'library',
                    },
                ],
                null,
                []
            ).cards[0].group
        ).toBe('library');
        const ungrouped = buildSettingsOverview(SECTIONS, null, []).cards[0];
        expect(ungrouped.group).toBeUndefined();
        expect('group' in ungrouped).toBe(false);
    });
});

describe('settingsCountKey', () => {
    // « 1 réglage », « 2 réglages », « 0 réglage » is not said: the summary
    // hides a zero count, so 0 takes the plural key like any other number.
    it('takes the singular key for one only', () => {
        expect(settingsCountKey('SETTINGS.SECTION_SIZE', 1)).toBe(
            'SETTINGS.SECTION_SIZE_ONE'
        );
        expect(settingsCountKey('SETTINGS.OVERVIEW_CHANGED', 2)).toBe(
            'SETTINGS.OVERVIEW_CHANGED_COUNT'
        );
        expect(settingsCountKey('SETTINGS.SECTION_SIZE', 0)).toBe(
            'SETTINGS.SECTION_SIZE_COUNT'
        );
    });
});

describe('a section on a phone held upright (3R-TEL-REGLAGES-F5)', () => {
    const card = (id: string, icon: string) => ({
        id,
        label: 'X',
        icon,
        size: 1,
        changed: 0,
    });

    // reglages.html:94 and :166: « Connexion au PC » is a PC and a phone.
    it('draws « Connexion au PC » as a device, every other section with its own icon', () => {
        expect(settingsPhoneIcon(card('server', 'refresh'))).toBe('devices');
        expect(settingsPhoneIcon(card('general', 'desktop_windows'))).toBe(
            'desktop_windows'
        );
        expect(settingsPhoneIcon(card('later', 'tune'))).toBe('tune');
    });

    // reglages.html:116, :126, :140, :167: a line under the head, for these
    // only — « Connexion au PC » its phone's own, and « Apparence », which
    // has no titles switch there.
    it('gives a line under its head to the sections that have a subtitle', () => {
        expect(SETTINGS_SECTION_SUBTITLES).toEqual({
            general: 'SETTINGS.GENERAL_SUBTITLE',
            appearance: 'SETTINGS.APPEARANCE_PHONE_SUBTITLE',
            playback: 'SETTINGS.PLAYBACK_SUBTITLE',
            epg: 'SETTINGS.EPG_SUBTITLE',
            dashboard: 'SETTINGS.DASHBOARD_SUBTITLE',
            server: 'SETTINGS.SERVER_PHONE_SUBTITLE',
            'phone-app': 'SETTINGS.PHONE_APP.SUBTITLE',
        });
    });
});
