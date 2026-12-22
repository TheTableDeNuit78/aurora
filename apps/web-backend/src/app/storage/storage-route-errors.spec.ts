import {
    InvalidPlaylistDocumentError,
    PlaylistPayloadMissingError,
} from './server-playlist-repository';
import {
    describeStorageError,
    StorageRequestError,
    toStorageErrorBody,
} from './storage-route-errors';

describe('toStorageErrorBody', () => {
    // Each row builds its error inside the test (a constructor run at load
    // time is attributed to no test); the label is what `%p` used to print.
    it.each<[string, number, string, () => unknown]>([
        [
            '[StorageRequestError: Playlist not found.]',
            404,
            'not_found',
            () =>
                new StorageRequestError(
                    404,
                    'not_found',
                    'Playlist not found.'
                ),
        ],
        [
            '[PlaylistPayloadMissingError: No stored payload to keep]',
            409,
            'payload_missing',
            () => new PlaylistPayloadMissingError(),
        ],
        [
            '[InvalidPlaylistDocumentError: A playlist document needs an id]',
            400,
            'invalid_body',
            () => new InvalidPlaylistDocumentError(),
        ],
        [
            '{"type": "entity.too.large"}',
            413,
            'too_large',
            () => ({ type: 'entity.too.large' }),
        ],
        [
            '{"type": "entity.parse.failed"}',
            400,
            'invalid_json',
            () => ({ type: 'entity.parse.failed' }),
        ],
        [
            '[Error: busy]',
            503,
            'storage_busy',
            () => Object.assign(new Error('busy'), { code: 'SQLITE_BUSY' }),
        ],
        [
            '[Error: SELECT secret FROM x]',
            500,
            'storage_error',
            () => new Error('SELECT secret FROM x'),
        ],
    ])('maps %s to %i', (_label, status, code, makeError) => {
        expect(toStorageErrorBody(makeError())).toMatchObject({
            status,
            code,
        });
    });

    it('never puts the raw error message into a 500 body or log line', () => {
        const error = new Error('password=hunter2');

        expect(JSON.stringify(toStorageErrorBody(error))).not.toContain(
            'hunter2'
        );
        expect(describeStorageError(error)).toBe('Error');
    });
});
