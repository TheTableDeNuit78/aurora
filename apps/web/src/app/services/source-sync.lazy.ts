/**
 * Lazy boundary for the phone's sync with the PC's server (the ⚠ titles,
 * « Retirer de ton accueil », what the phone reads): main.ts imports this
 * file dynamically, so source-sync stays off the startup path. A local file
 * rather than the library path because the app's other files import
 * `services` statically, which @nx/enforce-module-boundaries forbids for a
 * library the project also loads dynamically (3R-LINT-SERVICES-PARESSEUX).
 */
export { requestSourceServer } from '@iptvnator/services/source-sync';
