/**
 * Lazy boundary for the live channels' checker: live-channel-check.ts imports
 * this file dynamically, so the checker stays off the startup path. A local
 * file rather than the library path because the app's other files import
 * `portal-xtream-data-access` statically, which
 * @nx/enforce-module-boundaries forbids for a library the project also loads
 * dynamically (3R-LINT-SERVICES-PARESSEUX).
 */
export { LiveChannelChecker } from '@iptvnator/portal/xtream/muted-titles';
