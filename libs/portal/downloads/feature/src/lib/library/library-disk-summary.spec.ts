import type { DownloadItem } from '@iptvnator/services';
import { libraryDiskSummary } from './library-disk-summary';

function item(overrides: Partial<DownloadItem>): DownloadItem {
    return {
        id: 1,
        playlistId: 'playlist-a',
        xtreamId: 101,
        contentType: 'vod',
        title: 'Download',
        url: 'https://media.example.test/download',
        status: 'completed',
        bytesDownloaded: 2_500_000,
        ...overrides,
    };
}

describe('libraryDiskSummary', () => {
    it('counts the finished files and their size, like the Bibliothèque total', () => {
        const summary = libraryDiskSummary(
            [
                item({ id: 1, bytesDownloaded: 4 * 1024 ** 3 }),
                item({
                    id: 2,
                    contentType: 'episode',
                    seriesXtreamId: 77,
                    seasonNumber: 1,
                    episodeNumber: 1,
                    bytesDownloaded: 3 * 1024 ** 3,
                }),
                item({
                    id: 3,
                    contentType: 'episode',
                    seriesXtreamId: 77,
                    seasonNumber: 1,
                    episodeNumber: 2,
                    bytesDownloaded: 2.1 * 1024 ** 3,
                }),
                // Not on the disk yet, or no longer: left out.
                item({ id: 4, status: 'downloading', bytesDownloaded: 1e9 }),
                item({ id: 5, status: 'failed', bytesDownloaded: 1e9 }),
            ],
            'fr'
        );

        expect(summary).toEqual({
            files: 3,
            sizeValue: '9,1',
            sizeUnitKey: 'DOWNLOADS.THROUGHPUT.UNIT.GB',
        });
    });

    it('says nothing is there when the disk has no finished file', () => {
        expect(libraryDiskSummary([item({ status: 'queued' })], 'en')).toEqual({
            files: 0,
            sizeValue: '0',
            sizeUnitKey: 'DOWNLOADS.THROUGHPUT.UNIT.B',
        });
    });
});
