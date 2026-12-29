import {
    XTREAM_CONTENT_COLUMNS,
    xtreamContentFromColumns,
    xtreamContentToColumns,
} from './xtream-content-columns.util';

const film = {
    id: 1,
    category_id: 12,
    title: 'FR - Le Synthétique « d’été » "4K"\n',
    rating: '7.4',
    added: '1766400000',
    poster_url: 'http://127.0.0.1/a.jpg',
    epg_channel_id: null,
    tv_archive: null,
    tv_archive_duration: null,
    direct_source: '',
    xtream_id: 901,
    type: 'movie',
};
const channel = {
    ...film,
    id: 2,
    title: 'FR | Chaîne 日本',
    epg_channel_id: 'synthetic.fr',
    tv_archive: 1,
    tv_archive_duration: 7,
    type: 'live',
};

describe('a whole list as one text (5-TRAJET-DES-LISTES-F3)', () => {
    it('gives back the same rows, their fields in the same order', () => {
        const rows = [film, channel];
        const read = xtreamContentFromColumns<typeof film>(
            xtreamContentToColumns(rows)
        );
        expect(read).toEqual(rows);
        expect(read.map((row) => Object.keys(row))).toEqual([
            [...XTREAM_CONTENT_COLUMNS],
            [...XTREAM_CONTENT_COLUMNS],
        ]);
        expect(xtreamContentFromColumns(xtreamContentToColumns([]))).toEqual(
            []
        );
    });

    it('writes each field name nowhere, and refuses a text of other columns', () => {
        const text = xtreamContentToColumns([film]);
        expect(text).not.toContain('poster_url');
        // Its two halves come from two versions: said, never rows out of step.
        const other = JSON.stringify((JSON.parse(text) as unknown[]).slice(1));
        expect(() => xtreamContentFromColumns(other)).toThrow(
            'Unexpected columns'
        );
    });
});
