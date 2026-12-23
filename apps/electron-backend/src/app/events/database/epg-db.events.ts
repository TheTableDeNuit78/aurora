/**
 * EPG Database IPC event handlers
 *
 * Only the full-text programme search is exposed to the renderer
 * (`window.electron.searchEpgPrograms`). All other EPG persistence and
 * lookups run through the EPG worker (`workers/epg-database.ts`) and
 * `epg-query.service.ts` handlers registered in `epg.events.ts`.
 */

import { ipcMain } from 'electron';
import type { ElectronBridgeEpgSearchProgram } from '@iptvnator/shared/interfaces';
import { getDatabase } from '../../database/connection';
import {
    type GuideProgrammeRow,
    searchWholeGuide,
} from '../../database/operations/programme-search.operations';

/**
 * `db.all` hands back snake_case columns; the bridge promises the public
 * `EpgProgram` shape (`channel`, `desc`, `iconUrl`, …), so map here or every
 * consumer sees `program.channel === undefined`.
 */
export function toSearchProgram(
    row: GuideProgrammeRow
): ElectronBridgeEpgSearchProgram {
    return {
        start: row.start,
        stop: row.stop,
        channel: row.channel_id,
        title: row.title,
        desc: row.description,
        category: row.category,
        iconUrl: row.icon_url,
        rating: row.rating,
        episodeNum: row.episode_num,
        channelName: row.channel_name ?? null,
    };
}

const loggerLabel = '[EPG DB]';

/** The searches asked for: only the last one is still waited for. */
let searches = 0;

/** `searchWholeGuide`, past and future: catch-up plays what is over. */
ipcMain.handle(
    'EPG_DB_SEARCH_PROGRAMS',
    async (_event, searchTerm: string, limit = 50) => {
        try {
            const db = await getDatabase();
            const trimmedTerm = searchTerm.trim();

            if (!trimmedTerm) {
                return [];
            }

            const search = ++searches;
            const results = await searchWholeGuide(db, {
                term: trimmedTerm,
                limit,
                nowMs: Date.now(),
                isCurrent: () => search === searches,
            });
            return results.map(toSearchProgram);
        } catch (error) {
            console.error(loggerLabel, 'Error searching EPG programs:', error);
            throw error;
        }
    }
);
