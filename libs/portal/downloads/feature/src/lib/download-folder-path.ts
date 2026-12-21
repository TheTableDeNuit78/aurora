/** The download folder, cut before its last separator. */
export interface DownloadFolderParts {
    readonly prefix: string;
    readonly tail: string;
}

/**
 * Splits the download folder before its last separator (`/` or `\`), so the
 * page keeps its end (« \Aurora ») visible while the start gives way.
 */
export function splitDownloadFolder(path: string): DownloadFolderParts {
    const separatorIndex = Math.max(
        path.lastIndexOf('/'),
        path.lastIndexOf('\\')
    );
    return separatorIndex < 0
        ? { prefix: '', tail: path }
        : {
              prefix: path.slice(0, separatorIndex),
              tail: path.slice(separatorIndex),
          };
}
