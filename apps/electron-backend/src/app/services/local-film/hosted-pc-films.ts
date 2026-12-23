import { getDatabase } from '../../database/connection';
import type { PcFilms } from '../audio-relay/hosted-audio-relay';
import { sharedXtreamAccounts } from '../hosted-mirror-accounts';
import { localFilms } from './local-film.server';
import { listPcFilms, pcFilmPath } from './pc-films';

/**
 * Idea 137: this PC's downloads for its phone, read when it asks. The film is
 * served on this PC alone; the phone's server reads it there and passes it on.
 */
export const hostedPcFilms: PcFilms = {
    list: async () =>
        listPcFilms(await getDatabase(), await sharedXtreamAccounts()),
    open: async (id) => {
        const path = await pcFilmPath(await getDatabase(), id);
        return path ? localFilms.open(path) : null;
    },
};
