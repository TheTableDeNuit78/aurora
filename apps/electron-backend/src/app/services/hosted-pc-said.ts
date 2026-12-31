import { hostedPcFilm, type PcFilmPage } from './hosted-pc-film';
import { hostedPcStops } from './hosted-pc-stops';
import { pcLive } from './pc-live';

/**
 * Between the PC's page and his backup (the mobile app, 5.1), whether its
 * server runs or not.
 */
export const hostedPcLive = {
    /** What his other devices say there, for the page. */
    elsewhere: pcLive.elsewhere,
    /**
     * What the page says to its server goes there too: its stops, what it
     * reads, the places it lost, who it saw, its film. What is heard there,
     * `refresh` sets in the page; and « Continuer ici » on his phone takes
     * the film of `page`. Once.
     */
    link(refresh: () => Promise<unknown>, page: () => PcFilmPage | null): void {
        pcLive.follow({
            said: () => {
                const { pcStops, pcPlaying, pcLost, pcSeen } =
                    hostedPcStops.now();
                return {
                    playing: pcPlaying ?? [],
                    without: [],
                    stopped: pcStops,
                    losses: pcLost ?? [],
                    seen: pcSeen ?? [],
                    film: hostedPcFilm.now(),
                };
            },
            onChange: (listener) => {
                hostedPcStops.onChange(listener);
                hostedPcFilm.onChange(listener);
            },
            take: () => hostedPcFilm.letGo(page()),
        });
        pcLive.onHeard(() => void refresh().catch(() => undefined));
    },
};
