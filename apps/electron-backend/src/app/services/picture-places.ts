/**
 * How many pictures the app may be fetching at once, all sites together
 * (5-LOGOS-SERVEUR-MUET-RETIENT-LES-AUTRES-F3).
 *
 * Chromium stops at 10 for a page, and at 6 for one site, among the sites
 * that do not speak HTTP/2 (`ShouldStartRequest`,
 * services/network/resource_scheduler/resource_scheduler.cc). A site that no
 * longer answers keeps its 6 until the connection gives up, some twenty
 * seconds later: 6 467 of Hugo's channel logos are on such a site, and the
 * 13 746 logos of the live HTTP/1 sites shared the 4 places left (24 Dec
 * 2026). Two such sites took all ten, and no other logo left for 15 s.
 *
 * Ten sites at 6 each: a silent site now only holds its own places. The 6
 * for one site stay, so no provider is asked more than before.
 */
export const PICTURES_AT_ONCE = 60;

const FEATURES_SWITCH = 'enable-features';
const FEATURE = 'ThrottleDelayable';
/**
 * The connections it holds for, by Chromium's own names: a good one, and one
 * it has not judged yet. On a slow one Chromium keeps its choice: there, more
 * pictures at once would delay the rest.
 */
const CONNECTIONS = ['4G', 'Unknown'];

/** The slice of `Electron.CommandLine` this needs. */
export interface PicturePlacesCommandLine {
    getSwitchValue(name: string): string;
    appendSwitch(name: string, value: string): void;
}

/**
 * To call while the main script loads: Electron reads the features again
 * right after it, and never later. The features given on the command line
 * stay; the last value set for a switch replaces the others.
 */
export function openPicturePlaces(commandLine: PicturePlacesCommandLine): void {
    const given = commandLine.getSwitchValue(FEATURES_SWITCH);
    if (given.includes(FEATURE)) return;
    const rules = CONNECTIONS.map(
        (connection, index) =>
            `MaxDelayableRequests${index + 1}/${PICTURES_AT_ONCE}` +
            `/EffectiveConnectionType${index + 1}/${connection}`
    );
    commandLine.appendSwitch(
        FEATURES_SWITCH,
        [given, `${FEATURE}:${rules.join('/')}`].filter(Boolean).join(',')
    );
}
