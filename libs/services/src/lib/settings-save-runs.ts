import { Settings } from '@iptvnator/shared/interfaces';
import { epgSourceUrlsChanged } from './epg-source-settings.service';

/** The EPG a save starts from, writes, or puts back in the store. */
export type SettingsSaveEpg = Pick<Settings, 'epgUrl' | 'epgEnabled'>;

/** What a save that wrote the base does to the store. */
export interface SettingsSaveWritten {
    /**
     * True: the base lacks no flagged change, « not saved » goes. False: it
     * lacks one (a failed save's, or a newer write this older one replaced),
     * « not saved » comes back.
     */
    clearsFailure: boolean;
    /**
     * The EPG list in the base changed with this write: the sources
     * follow it.
     */
    epgUrlsChanged: boolean;
    /**
     * The base's EPG, when this save ends the last one running after a
     * failure, or after an older save wrote over a newer one.
     */
    putBack: SettingsSaveEpg | undefined;
}

/** What a failed save does to the store. */
export interface SettingsSaveFailed {
    /**
     * « Not saved », unless the base holds the write of a save started after
     * it (that write has its change).
     */
    flagged: boolean;
    /** The base's EPG, when this save ends the last one running. */
    putBack: SettingsSaveEpg | undefined;
}

/** One save, from its start to its end (written, failed, or both). */
export interface SettingsSaveRun {
    written(saved: SettingsSaveEpg): SettingsSaveWritten;
    failed(): SettingsSaveFailed;
}

/**
 * A new object; the list is shared (nothing changes a settings list in
 * place).
 */
const copyEpg = (epg: SettingsSaveEpg): SettingsSaveEpg => ({
    epgUrl: epg.epgUrl,
    epgEnabled: epg.epgEnabled,
});

/**
 * Follows the settings saves that overlap (they have no queue), so that the
 * EPG in the store, the EPG in the base and « not saved » agree whichever save
 * ends first. As for the language: while another save runs, a failed save
 * leaves the store's EPG (that save may write it); once none runs, after a
 * failure, the store goes back to the EPG the base holds — the last one
 * written, else the one before these saves. An older save that writes over a
 * newer one counts as that newer one failing. In the app the writes end in the
 * order they started (settings-storage.ts: one IndexedDB connection and
 * readwrite transaction per write, served in turn; the other engines write at
 * once): the other orders come from the tests, or from a future change.
 */
export class SettingsSaveRuns {
    /** Saves started so far: a save's number is its rank. */
    private started = 0;
    private running = 0;
    /**
     * The EPG the base holds: the last one written in this round, else the
     * store's EPG when the round started.
     */
    private baseEpg: SettingsSaveEpg = { epgUrl: [] };
    /** The number of the save the base holds (0: none yet). */
    private baseSave = 0;
    /**
     * The highest number of a save whose change the base lost — flagged
     * failed, or written over by an older save (0: none). It stays once a
     * later write holds that change: only a write from a save started after
     * it holds every such change.
     */
    private uncoveredFailure = 0;
    /**
     * A save failed, or an older save wrote over a newer one, since the saves
     * now running started: the last one to end puts the base's EPG back.
     */
    private failedWhileRunning = false;

    start(epgBefore: SettingsSaveEpg): SettingsSaveRun {
        const save = ++this.started;
        if (this.running === 0) {
            this.baseEpg = copyEpg(epgBefore);
            this.failedWhileRunning = false;
        }
        this.running += 1;
        let ended = false;
        // Once only: an error after the write reaches failed() too.
        const end = (failed: boolean): SettingsSaveEpg | undefined => {
            if (ended) return undefined;
            ended = true;
            this.running -= 1;
            if (failed) this.failedWhileRunning = true;
            return this.running === 0 && this.failedWhileRunning
                ? copyEpg(this.baseEpg)
                : undefined;
        };
        return {
            written: (saved) => {
                const epgUrlsChanged = epgSourceUrlsChanged(
                    this.baseEpg.epgUrl,
                    saved.epgUrl
                );
                // An older save wrote over a newer one: the base lost that
                // write's changes, as if that newer save had failed.
                if (save < this.baseSave) {
                    this.uncoveredFailure = Math.max(
                        this.uncoveredFailure,
                        this.baseSave
                    );
                    this.failedWhileRunning = true;
                }
                this.baseEpg = copyEpg(saved);
                this.baseSave = save;
                return {
                    clearsFailure: save > this.uncoveredFailure,
                    epgUrlsChanged,
                    putBack: end(false),
                };
            },
            failed: () => {
                // The base holds a save started after this one: it has
                // this change.
                const flagged = save >= this.baseSave;
                if (flagged)
                    this.uncoveredFailure = Math.max(
                        this.uncoveredFailure,
                        save
                    );
                return { flagged, putBack: end(true) };
            },
        };
    }
}
