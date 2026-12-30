import {
    sectionOfSettingsPath,
    settingRowOfPath,
} from './settings-change-tracking';
import { SettingsSection } from './settings.models';

/**
 * The summary card icon of each settings page, by its registry name: the
 * mock-up's drawing of the matching section (notes/maquettes-validees/
 * reglages.html, frame 1) — General is its « Système » screen, TMDB its
 * « Métadonnées » tag, Server its « Synchronisation » arrows, Backup its
 * « Données » cylinder. The pages the mock-up does not have keep the icon
 * of their kind.
 */
export const SETTINGS_SECTION_ICONS: Readonly<Record<string, string>> = {
    general: 'desktop_windows',
    appearance: 'palette',
    playback: 'play_circle',
    epg: 'calendar_month',
    dashboard: 'dashboard',
    // lucide's tag (`loyalty` is the registry name that draws it).
    tmdb: 'loyalty',
    server: 'refresh',
    backup: 'storage',
    'phone-app': 'smartphone',
};

/**
 * On the phone, « Connexion au PC » (the server's section) is a device, drawn
 * as a PC and a phone (reglages.html:94 and :166, T-REGLAGES-APPAREILS): the
 * summary's line and the section's own head. The PC keeps its arrows.
 */
export const SETTINGS_PHONE_SECTION_ICONS: Readonly<Record<string, string>> = {
    server: 'devices',
};

/**
 * A section's line under its head on a phone (reglages.html:116, :126, :140,
 * `.sec-sous`): the page's subtitle, which the PC keeps for screen readers.
 * A section without one has no line. « Connexion au PC » has the phone's
 * own (reglages.html:167), and « Apparence » too, which has no titles switch
 * there: the head that shows it is the phone's alone.
 */
export const SETTINGS_SECTION_SUBTITLES: Readonly<Record<string, string>> = {
    general: 'SETTINGS.GENERAL_SUBTITLE',
    appearance: 'SETTINGS.APPEARANCE_PHONE_SUBTITLE',
    playback: 'SETTINGS.PLAYBACK_SUBTITLE',
    epg: 'SETTINGS.EPG_SUBTITLE',
    dashboard: 'SETTINGS.DASHBOARD_SUBTITLE',
    server: 'SETTINGS.SERVER_PHONE_SUBTITLE',
    'phone-app': 'SETTINGS.PHONE_APP.SUBTITLE',
};

export interface SettingsOverviewCard {
    readonly id: string;
    readonly label: string;
    readonly icon: string;
    /** Settings the page holds, 0 until the search index has counted them. */
    readonly size: number;
    /** Values on the page that differ from their default. */
    readonly changed: number;
    /** The section's navigation group, absent when it has none. */
    readonly group?: string;
}

export interface SettingsOverview {
    readonly settings: number;
    readonly sections: number;
    readonly changed: number;
    readonly cards: readonly SettingsOverviewCard[];
}

/** A section's icon on a phone held upright. */
export function settingsPhoneIcon(card: SettingsOverviewCard): string {
    return SETTINGS_PHONE_SECTION_ICONS[card.id] ?? card.icon;
}

/** « 1 réglage » / « N réglages », and the same for what changed. */
export function settingsCountKey(base: string, count: number): string {
    return count === 1 ? `${base}_ONE` : `${base}_COUNT`;
}

/**
 * The summary the settings open on: « N réglages en M sections · K changés »,
 * then a card per page. `changedPaths` are the dotted leaf paths that differ
 * from the defaults; like the save bar, a nested group counts per leaf, and a
 * page that is not offered counts nowhere. A value no row shows any more (the
 * player) counts nowhere either: a card's « N changés » is the number of
 * « changé » chips its page shows. `shownRows` are the rows this device draws,
 * `null` while nobody knows: the PC's guide view, taken from the backup, is no
 * change a phone can show (4.54).
 */
export function buildSettingsOverview(
    sections: readonly SettingsSection[],
    sizes: Readonly<Record<string, number>> | null,
    changedPaths: readonly string[],
    shownRows: ReadonlySet<string> | null = null
): SettingsOverview {
    const changedBySection = new Map<string, number>();
    for (const path of changedPaths) {
        const row = settingRowOfPath(path);
        const section =
            row && (!shownRows || shownRows.has(row))
                ? sectionOfSettingsPath(path)
                : null;
        if (section) {
            changedBySection.set(
                section,
                (changedBySection.get(section) ?? 0) + 1
            );
        }
    }
    const cards = sections.map((section) => ({
        id: section.id,
        label: section.label,
        icon: SETTINGS_SECTION_ICONS[section.id] ?? section.icon,
        size: sizes?.[section.id] ?? 0,
        changed: changedBySection.get(section.id) ?? 0,
        // The phone's summary groups its lines by it (T-REGLAGES).
        ...(section.group ? { group: section.group } : {}),
    }));
    return {
        settings: cards.reduce((total, card) => total + card.size, 0),
        sections: cards.length,
        changed: cards.reduce((total, card) => total + card.changed, 0),
        cards,
    };
}
