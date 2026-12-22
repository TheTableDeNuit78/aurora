/**
 * Database connection re-export from shared library
 * This file maintains backwards compatibility for existing imports
 */

export {
    getDatabase,
    initDatabase,
    isDatabaseOpen,
    getDatabasePath,
    closeDatabase,
} from '@iptvnator/shared/database';
