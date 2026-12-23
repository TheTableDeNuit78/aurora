import type { ElectronDownloadFileKeptReason } from './electron-api.interface';

/**
 * Idea 145 — « Déplacer vers… » and « Retrouver le fichier… » in
 * Téléchargements: what the main process answers to the page.
 */

/** Why « Déplacer vers… » left a file where it was: nothing of it is lost. */
export type ElectronDownloadUnmovedReason =
    | ElectronDownloadFileKeptReason
    | 'same-folder'
    | 'no-room'
    /** Over 4 GB, and the disk is a FAT32 one. */
    | 'too-large'
    /** « Arrêter » was pressed. */
    | 'stopped';

export type ElectronDownloadFileRelocation =
    | {
          readonly id: number;
          readonly moved: true;
          /** The old file is held by a player: it goes at the next start. */
          readonly leftover?: true;
      }
    | {
          readonly id: number;
          readonly moved: false;
          readonly reason: ElectronDownloadUnmovedReason;
      };

export type ElectronDownloadRelocationResult =
    | {
          readonly outcome: 'done';
          readonly folder: string;
          readonly results: readonly ElectronDownloadFileRelocation[];
      }
    /** Looked at before anything moves: nothing did. */
    | {
          readonly outcome: 'no-room';
          readonly neededBytes: number;
          readonly freeBytes: number;
      }
    /**
     * `canceled`: no folder was chosen; `busy`: files are already on their
     * way; `folder-refused`: Windows lets nothing be written there.
     */
    | {
          readonly outcome:
              'canceled' | 'busy' | 'folder-refused' | 'unavailable';
      };

/** A copy to another disk, as it goes; a move on one disk is instant. */
export interface ElectronDownloadRelocationProgress {
    readonly downloadId: number;
    /** Of every file asked for, those already moved included. */
    readonly movedBytes: number;
    readonly totalBytes: number;
}

export type ElectronDownloadFoundFile =
    /** `count`: the file, and those that had left the same folder with it. */
    | { readonly outcome: 'found'; readonly count: number }
    | {
          readonly outcome: 'refused';
          readonly reason: ElectronDownloadFileKeptReason;
      }
    | { readonly outcome: 'canceled' | 'unavailable' };
