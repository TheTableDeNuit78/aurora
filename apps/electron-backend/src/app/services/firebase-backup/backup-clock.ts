// Moved to the library the app of the phone sends the backup with too (5.1);
// importers keep this path.
export {
    BACKUP_CLOCK_BRANCH,
    BACKUP_CLOCK_MAX_GAP_MS,
    BACKUP_CLOCK_MAX_ROUND_TRIP_MS,
    BACKUP_CLOCK_REMEASURE_MS,
    BackupClock,
    measureBackupClock,
    nextBackupClockGap,
} from '@iptvnator/shared/firebase-backup';
export type {
    BackupClockDeps,
    BackupClockHost,
    BackupClockSample,
} from '@iptvnator/shared/firebase-backup';
