/**
 * Lazy boundary for where VLC left a film of the phone app: main.ts loads this
 * file, never the library itself, which the app's other files import
 * statically (@nx/enforce-module-boundaries, as `source-sync.lazy.ts`).
 */
export { hearOtherPlayer } from '@iptvnator/portal/xtream/phone-other-player-return';
