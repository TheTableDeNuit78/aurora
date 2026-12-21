import { splitDownloadFolder } from './download-folder-path';

describe('splitDownloadFolder', () => {
    it.each([
        ['', { prefix: '', tail: '' }],
        ['Downloads', { prefix: '', tail: 'Downloads' }],
        [
            'C:\\Users\\Hugo\\Videos\\Aurora',
            { prefix: 'C:\\Users\\Hugo\\Videos', tail: '\\Aurora' },
        ],
        ['/home/hugo/Aurora', { prefix: '/home/hugo', tail: '/Aurora' }],
        // Mixed separators: the last one wins.
        ['D:/Films\\Aurora', { prefix: 'D:/Films', tail: '\\Aurora' }],
        ['/Aurora', { prefix: '', tail: '/Aurora' }],
    ])('splits %p before its last separator', (path, expected) => {
        expect(splitDownloadFolder(path)).toEqual(expected);
    });
});
