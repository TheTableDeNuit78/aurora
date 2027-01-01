/**
 * Runtime capabilities a settings row can depend on. The settings search
 * index must hide rows the settings page itself never renders on this
 * runtime, otherwise search would "find" settings the user cannot reach.
 */
export type SettingsSearchRequirement =
    | 'desktop'
    /** The page opened in a browser, the phone's: not the desktop app. */
    | 'browser-page'
    /** XMLTV sources: import and data management (desktop today). */
    | 'epg'
    /** Any guide, XMLTV or a portal's own: the EPG page's display rows. */
    | 'epg-display'
    | 'startup-window-mode'
    | 'wait-during-games'
    | 'vod-multi-source'
    /** M3U shows (`m3uPlaylistsShown`): the setting, or a playlist there. */
    | 'm3u-playlists'
    /**
     * Not a phone held upright (`TOUCH_PHONE_MEDIA`). There, in server mode,
     * the accounts are the PC's: Backup's « remove all » would wipe them
     * (Hugo, 7 Dec 2026 at 21:36, #2188; choice C395 c).
     */
    | 'pc-layout'
    /**
     * Backup's page: `pc-layout`, or the phone app, which reads the Firebase
     * backup there itself (the mobile app, 4.2). « Remove all » keeps
     * `pc-layout`.
     */
    | 'backup-page'
    /**
     * Not a phone touched by the finger alone (`FINGER_PHONE_MEDIA`): the
     * row changes only what a pointer that hovers shows (C395 c).
     */
    | 'hover-pointer'
    /** In the phone app (`phoneApp()`), never in a browser. */
    | 'phone-app'
    /**
     * The app that asks the provider for its new titles itself: the PC's, the
     * phone's (the mobile app, 4.43); never a page in a browser (C395 c).
     */
    | 'update-period'
    /** Not in the phone app: it goes by no PC (the mobile app, 4.51). */
    | 'pc-link';

export type SettingsSearchCapabilities = Readonly<
    Record<SettingsSearchRequirement, boolean>
>;

/** Settings navigation groups; About has none and sits in the footer. */
export type SettingsNavGroup = 'app' | 'library' | 'devices' | 'data';

/** One routed settings section page (`/workspace/settings/:id`). */
export interface SettingsSectionDefinition {
    readonly id: string;
    /** Short label used by the section navigation. */
    readonly navLabelKey: string;
    /** Its name on a phone held upright, when it differs there. */
    readonly phoneNavLabelKey?: string;
    readonly icon: string;
    readonly requires?: readonly SettingsSearchRequirement[];
    /** Navigation group; omitted for sections pinned to the footer. */
    readonly group?: SettingsNavGroup;
}

/**
 * One searchable settings row. `id` is also the row's `data-setting-id`
 * anchor on the settings page, which is how a search result scrolls to and
 * highlights the row.
 */
export interface SettingsSearchEntry {
    readonly id: string;
    readonly section: string;
    readonly labelKey: string;
    /** Its label on a phone held upright, when it differs there. */
    readonly phoneLabelKey?: string;
    readonly descriptionKey?: string;
    /** Its description there, when the PC's speaks of the mouse. */
    readonly phoneDescriptionKey?: string;
    /**
     * Untranslated synonyms. They are matched in addition to the translated
     * label and description, so English terms ("dark", "failover", "subtitles")
     * keep working under every UI language. The French ones people type are
     * apart, one line per row (`settings-search-words-fr.ts`).
     */
    readonly keywords?: readonly string[];
    readonly requires?: readonly SettingsSearchRequirement[];
    /**
     * Row to reveal when this one is not rendered for the current form
     * state, e.g. the Up Next card while the shared controls are off: the
     * user lands on the control that makes the searched row appear.
     */
    readonly fallbackId?: string;
}

/** A matched entry with its translated texts, ready to render. */
export interface SettingsSearchResult {
    readonly entry: SettingsSearchEntry;
    readonly section: SettingsSectionDefinition;
    readonly label: string;
    readonly description: string;
    readonly sectionLabel: string;
    readonly score: number;
}

export type { SettingsRevealRequest } from '../settings-reveal.service';
