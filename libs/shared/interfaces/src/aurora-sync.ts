/**
 * 3R-OCTETS-DEMARRAGE-DEPASSE (8 Dec 2026): the passes that keep the ⚠ titles
 * and the titles taken off the Home page the same on the PC and on the phone,
 * as an entry of their own, like `history-sync` and `favorites-sync`. A
 * module the main entry (`index.ts`) exports is on the startup path as soon
 * as any screen uses it — esbuild places a file by what `main` can reach —,
 * so these three, loaded on demand (`apps/web/src/main.ts`, the Home page),
 * weighed 8,875 bytes at the launch while they were exported there. Their
 * three names the launch does read stay in the main entry
 * (`lib/aurora-sync-keys`). Never import this entry from the startup path.
 */
export * from './lib/aurora-muted-sync';
export * from './lib/aurora-home-hidden-sync';
export * from './lib/aurora-home-hidden-version';
