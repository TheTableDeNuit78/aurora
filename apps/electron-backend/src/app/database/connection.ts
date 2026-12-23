/**
 * Database connection re-export from shared library
 * This file maintains backwards compatibility for existing imports
 */

export {
    getDatabase,
    initDatabase,
    isDatabaseOpen,
    isDatabaseFileCurrent,
    getDatabasePath,
    closeDatabase,
} from '@iptvnator/shared/database';
