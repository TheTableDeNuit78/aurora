// The shell alone: its route opens this whole file at every start, so a page
// named here loads before the home page can draw. The accounts' page has its
// own path, @iptvnator/workspace/shell/feature/sources.
export * from './lib/workspace-shell/workspace-shell.component';
