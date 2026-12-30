/**
 * 3R-OCTETS-DEMARRAGE-DEPASSE (8 Dec 2026): the pass that keeps the titles
 * taken off the Home page the same on the PC and on the phone, as an entry of
 * its own, like `history-sync` and `favorites-sync`. A module the main entry
 * (`index.ts`) exports is on the startup path as soon as any screen uses it —
 * esbuild places a file by what `main` can reach —, so these, loaded on demand
 * (`apps/web/src/main.ts`, the Home page), weighed on the launch while they
 * were exported there. Their two names the launch does read stay in the main
 * entry (`lib/aurora-sync-keys`). Never import this entry from the startup
 * path.
 */
export * from './lib/aurora-home-hidden-sync';
export * from './lib/aurora-home-hidden-version';
// Idea 122: his own lists, merged between his PCs.
export * from './lib/aurora-title-lists';
export * from './lib/aurora-title-lists-sync';
// The titles hidden, the versions chosen, the searches waited for.
export * from './lib/aurora-own-lists';
// One rule to merge any of them, for the PC's base and the phone's app.
export * from './lib/aurora-backup-lists-merge';
