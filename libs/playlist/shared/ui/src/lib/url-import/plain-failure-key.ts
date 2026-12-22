/**
 * The plain sentence of a failed list (`playlistFailureKey`), loaded on demand
 * by url-playlist-import.ts with the first failure, off the startup path.
 *
 * 3R-LINT-IMPORT-DYNAMIQUE-INTERFACES-F4: importing
 * `@iptvnator/shared/interfaces/host-unreachable` dynamically from there made
 * Nx see the whole shared-interfaces library as lazy-loaded, and
 * `nx lint playlist-shared-ui` forbade the project's 35 static imports of it.
 * A module of this project, imported on demand, keeps the same chunk off the
 * startup path with a static import inside.
 */
export { playlistFailureKey } from '@iptvnator/shared/interfaces/host-unreachable';
