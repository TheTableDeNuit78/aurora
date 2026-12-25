import {
    parseAuroraElsewhereStops,
    type AuroraElsewhereStop,
    type AuroraOthersSeen,
    type ElectronBridgeApi,
} from '@iptvnator/shared/interfaces';

/** What the PC's page says to its server (`PlayingStreamsService`). */
interface PcStopsSaid {
    readonly stops: AuroraElsewhereStop[];
    readonly playing: string[];
    readonly lost: AuroraElsewhereStop[];
    /** Its players' alone: only while a download runs, none playing too. */
    readonly players: string[] | undefined;
    readonly seen: readonly AuroraOthersSeen[];
}

/**
 * Says it, without the words at the end that have nothing in them. The
 * answer: the downloads the provider cut, none when it could not be said.
 */
export async function tellPcStops(
    tellServer: NonNullable<ElectronBridgeApi['hostedServerPcStops']>,
    { stops, playing, lost, players, seen }: PcStopsSaid
): Promise<AuroraElsewhereStop[]> {
    const cut = await (
        seen.length
            ? tellServer(stops, playing, lost, players, seen)
            : players
              ? tellServer(stops, playing, lost, players)
              : lost.length
                ? tellServer(stops, playing, lost)
                : playing.length
                  ? tellServer(stops, playing)
                  : tellServer(stops)
    ).catch(() => undefined);
    return parseAuroraElsewhereStops(cut);
}
