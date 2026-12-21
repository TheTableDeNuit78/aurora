/**
 * The cold-start language hint lives beside the settings store, which starts
 * from it when nothing is saved yet, so the settings form never contradicts
 * the language on screen. With no hint (a first start) Aurora opens in French
 * (choice C33 A).
 */
export {
    PREFERRED_LANGUAGE_STORAGE_KEY,
    readPreferredLanguage as getInitialLanguage,
    rememberLanguage,
} from '@iptvnator/services';
