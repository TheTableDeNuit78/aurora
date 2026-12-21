import {
    isLiveSectionTitle,
    liveChannelShownName,
    withoutLiveSectionTitles,
    withoutLiveSectionTitlesOf,
} from './live-section-titles.util';

const row = (
    xtream_id: number,
    title: string,
    extra: { epg_channel_id?: string | null; tv_archive?: number | string } = {}
) => ({ xtream_id, title, epg_channel_id: null, tv_archive: 0, ...extra });

// Idea 7, C104 B (Hugo, 22 Nov 2026 at 14:56): the « ##### SPORT ##### » rows
// filed among the channels are hidden from Direct, never a channel.
describe('live section titles', () => {
    it('knows a framed name with nothing to play by', () => {
        expect(isLiveSectionTitle(row(1, '##### SPORT #####'))).toBe(true);
        expect(
            isLiveSectionTitle(row(2, '---------- Τοπικά -----------'))
        ).toBe(true);
        expect(
            isLiveSectionTitle({ name: '##### GENERAL #####', title: null })
        ).toBe(true);
    });

    it('keeps a framed name that has a guide or an archive', () => {
        expect(
            isLiveSectionTitle(
                row(1, '##### SPORT #####', { epg_channel_id: 'sport.fr' })
            )
        ).toBe(false);
        expect(
            isLiveSectionTitle(row(2, '##### SPORT #####', { tv_archive: 1 }))
        ).toBe(false);
        expect(
            isLiveSectionTitle(row(3, '##### SPORT #####', { tv_archive: '1' }))
        ).toBe(false);
        expect(
            isLiveSectionTitle(
                row(4, '##### SPORT #####', { epg_channel_id: '  ' })
            )
        ).toBe(true);
    });

    it('never takes a channel with a mark for a section title', () => {
        expect(isLiveSectionTitle(row(1, 'FR - TF1 FHD ◉'))).toBe(false);
        expect(isLiveSectionTitle(row(2, '- NO EVENT -'))).toBe(false);
        expect(isLiveSectionTitle(row(3, 'FR - TF1'))).toBe(false);
    });

    it('takes the section titles out of the list, in its order', () => {
        const sport = row(1, '##### SPORT #####');
        const tf1 = row(2, 'FR - TF1');
        const news = row(3, '##### NEWS #####');
        const lci = row(4, 'FR - LCI •');
        expect(
            withoutLiveSectionTitles([sport, tf1, news, lci], false)
        ).toEqual([tf1, lci]);
    });

    it('gives the same list back when nothing goes, or when they are shown', () => {
        const rows = [row(1, 'FR - TF1'), row(2, 'FR - M6')];
        expect(withoutLiveSectionTitles(rows, false)).toBe(rows);
        const framed = [row(1, '##### SPORT #####'), row(2, 'FR - TF1')];
        expect(withoutLiveSectionTitles(framed, true)).toBe(framed);
    });

    it('reads only Direct’s rows: a film’s framed name is not its business', () => {
        const framed = [row(1, '##### SPORT #####'), row(2, 'FR - TF1')];
        expect(withoutLiveSectionTitlesOf('live', framed, false)).toEqual([
            framed[1],
        ]);
        expect(withoutLiveSectionTitlesOf('movie', framed, false)).toBe(framed);
    });

    it('writes a channel’s name without its frames, its title first', () => {
        expect(liveChannelShownName({ title: 'FR - TF1 FHD ◉' })).toBe(
            'FR - TF1 FHD'
        );
        expect(liveChannelShownName({ name: '##### LIVE EVENT #####' })).toBe(
            'LIVE EVENT'
        );
        expect(liveChannelShownName({})).toBe('');
    });
});
