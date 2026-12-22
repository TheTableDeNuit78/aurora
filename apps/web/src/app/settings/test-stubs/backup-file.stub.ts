/** A backup file whose settings carry this `downloadFolder`. */
export function backupFileWithDownloadFolder(downloadFolder: unknown): string {
    return JSON.stringify({
        kind: 'iptvnator-playlist-backup',
        version: 1,
        settings: { epgUrls: [], values: { downloadFolder } },
        playlists: [],
    });
}
