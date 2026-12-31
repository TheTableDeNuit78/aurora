// Read at start (app.config.ts): whole files only, `export *`. One
// `export { Name }` here keeps this file in the build, and every file it cites
// joins the first load.
export * from './lib/account-info/account-info.interface';
export * from './lib/account-info/account-connections';
export * from './lib/data-sources';
export * from './lib/data-sources/provider-catalog-quiet';
export * from './lib/services';
export * from './lib/services/xtream-server-mirrors.service';
export * from './lib/stores';
export * from './lib/clicked-star-notes';
export * from './lib/seen-favorites';
export * from './lib/with-favorites.feature';
export * from './lib/with-recent-items';
export * from './lib/pc-other-player-return';
export * from './lib/content-metadata-backfill';
export * from './lib/xtream-content-metadata.util';
export * from './lib/xtream-state';
export * from './lib/streaming-platforms.util';
export * from './lib/live-twin-channels.util';
export * from './lib/live-version-lines.util';
export type { XtreamLiveLines } from './lib/stores/features/with-selection-live-lines.util';
export * from './lib/live-section-titles.util';
export * from './lib/hidden-channels.util';
export * from './lib/merge-duplicates-saved.util';
