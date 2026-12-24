import {
    groupLiveTwins,
    indexLiveVersions,
    isHevcName,
    liveTwinKey,
    liveTwinsOf,
    liveVersionMarksOf,
    liveVersionName,
    liveVersionsOf,
    liveWorkingVersion,
} from './live-twin-channels.util';
import {
    liveChannelKey,
    liveChannelVersions,
    liveLineCounts,
    liveLines,
} from './live-version-lines.util';

const row = (xtream_id: number, title: string, category_id = 1) => ({
    xtream_id,
    title,
    category_id,
});

// Idea 3 (Hugo, 22 Nov 2026 at 14:56; the old Direct's D303): the channels
// a provider sends twice under the same name are one channel.
describe('live twin channels', () => {
    it('keys a channel by its name, case and spaces aside', () => {
        expect(liveTwinKey('FR - FRANCE 2')).toBe('fr - france 2');
        expect(liveTwinKey('  fr -  France   2 ')).toBe('fr - france 2');
        expect(liveTwinKey('İNŞAAT TV')).toBe(liveTwinKey('inşaat tv'));
    });

    it('never joins two channels the quality or the accent tells apart', () => {
        expect(liveTwinKey('FR - CANAL+ HD')).not.toBe(
            liveTwinKey('FR - CANAL+ 4K')
        );
        expect(liveTwinKey('FR - CANAL+ HD')).not.toBe(
            liveTwinKey('FR - CANAL+')
        );
        expect(liveTwinKey('TÉLÉ 1')).not.toBe(liveTwinKey('TELE 1'));
    });

    // Idea 7 (C104 A): the name as the tile writes it, without its frames.
    it('reads a name without its frames', () => {
        expect(liveTwinKey('CAFR - LCN HD ◉')).toBe(
            liveTwinKey('CAFR - LCN HD')
        );
        expect(liveTwinKey('FR| DISNEY+ 5 - ')).toBe(
            liveTwinKey('FR| DISNEY+ 5')
        );
        expect(liveTwinKey('FR - TF1 FHD ◉')).not.toBe(liveTwinKey('FR - TF1'));
    });

    it('keeps the first row of each channel, in the list’s order', () => {
        const first = row(1, 'FR - FRANCE 2');
        const other = row(2, 'FR - TF1');
        const twin = row(3, 'fr - france 2', 2);
        const third = row(4, 'FR - FRANCE 2 ');

        expect(groupLiveTwins([first, other, twin, third])).toEqual([
            first,
            other,
        ]);
        expect(groupLiveTwins([twin, other, first])).toEqual([twin, other]);
    });

    it('hands the same list back when no channel comes twice', () => {
        const rows = [row(1, 'FR - TF1'), row(2, 'FR - M6')];

        expect(groupLiveTwins(rows)).toBe(rows);
    });

    it('never groups rows without a name', () => {
        const rows = [row(1, ''), row(2, '  '), { xtream_id: 3, title: null }];

        expect(groupLiveTwins(rows)).toBe(rows);
    });

    it('reads the API’s name when a row has no title', () => {
        const first = { xtream_id: 1, name: 'FR - LCI' };
        const twin = { xtream_id: 2, name: 'FR - LCI' };

        expect(groupLiveTwins([first, twin])).toEqual([first]);
    });

    it('groups within each scope only, for a category’s count', () => {
        const general = row(1, 'FR - FRANCE 2', 1);
        const caribbean = row(2, 'FR - FRANCE 2', 2);
        const backup = row(3, 'FR - FRANCE 2', 1);

        expect(
            groupLiveTwins([general, caribbean, backup], (item) =>
                String(item.category_id)
            )
        ).toEqual([general, caribbean]);
    });

    it('finds a channel’s other streams, never its own nor a copy of it', () => {
        const channel = row(1, 'FR - DAZN 1 FHD', 1);
        const copy = row(1, 'FR - DAZN 1 FHD', 2);
        const twin = row(2, 'FR - DAZN 1 FHD', 3);
        const sameTwinElsewhere = row(2, 'FR - DAZN 1 FHD', 4);
        const third = row(5, 'fr - dazn 1 fhd', 1);
        const other = row(6, 'FR - DAZN 2 FHD', 1);

        expect(
            liveTwinsOf(channel, [
                channel,
                copy,
                other,
                twin,
                sameTwinElsewhere,
                third,
            ])
        ).toEqual([twin, third]);
        expect(liveTwinsOf(row(9, ''), [row(10, '')])).toEqual([]);
    });
});

// C235 b and C236 a (Hugo, 30 Nov 2026 at 17:59, 18:07 and 18:12): one
// channel's versions, its name without the country nor the quality. The names
// are his provider's (a copy of his base, read only, 30 Nov 2026 at 18:14).
describe('live channel versions', () => {
    const version = (
        xtream_id: number,
        title: string,
        epg_channel_id: string | null = null
    ) => ({ xtream_id, title, epg_channel_id });

    it('brings a name back to its channel, its country apart', () => {
        expect(liveVersionName('FR - FRANCE 2 FHD ◉')).toEqual({
            country: 'fr',
            channel: 'france 2',
        });
        expect(liveVersionName('FR - FRANCE 2 HEVC').channel).toBe('france 2');
        expect(liveVersionName('FR - FRANCE 2 4K').channel).toBe('france 2');
        expect(liveVersionName('BE - FRANCE 2 HD')).toEqual({
            country: 'be',
            channel: 'france 2',
        });
        expect(liveVersionName('|FR| TF1 HD')).toEqual({
            country: 'fr',
            channel: 'tf1',
        });
        expect(liveVersionName('CAFR: TVA HD')).toEqual({
            country: 'cafr',
            channel: 'tva',
        });
    });

    // Idea 44: what the button of a line writes, and what joins two rows.
    it('reads the quality a name writes, and one channel per country, else per category', () => {
        const marks = (title: string) =>
            liveVersionMarksOf({ title }).join(' ');
        expect(marks('FR - TF1 FHD H.265')).toBe('FHD HEVC');
        expect(marks('|4K| TF1 HDR/UHD/4K')).toBe('4K HDR');
        expect(marks('FR - TF1 +1')).toBe('');
        // In raised letters, as 451 channels of Hugo's account write it.
        expect(marks('FR - TF1 ᴴᴰ')).toBe('HD');
        expect(marks('FR - TF1 ⁴ᴷ ʰᵉᵛᶜ')).toBe('4K HEVC');

        const key = (title: string, category_id = '1') =>
            liveChannelKey({ xtream_id: 1, title, category_id });
        expect(key('FR - TF1 4K')).toBe(key('|FR| TF1 HD', '2'));
        expect(key('FR - TF1 HD')).not.toBe(key('BE - TF1 HD'));
        expect(key('FR - TF1 +1')).not.toBe(key('FR - TF1'));
        expect(key('RTL HD')).toBe(key('RTL'));
        expect(key('RTL HD')).not.toBe(key('RTL', '2'));
        expect(key('##### SPORT #####')).toBe('');
    });

    it('joins one same name filed in two categories, and keeps each category its own versions', () => {
        const [hd, plain, hdElsewhere, alone] = [
            row(1, 'RTL HD'),
            row(2, 'RTL'),
            row(3, 'RTL HD', 2),
            row(4, 'FR - TF1 ⁴ᴷ', 2),
        ];
        const rows = [hd, plain, hdElsewhere, alone];
        const none = {
            open: null,
            chosen: new Map<string, typeof hd>(),
            starred: new Set<number>(),
        };

        expect(liveLines(rows, none, new Set())).toEqual([hd, alone]);
        // Two of its versions found by a search, a third one chosen since.
        const sd = row(5, 'RTL SD');
        const channel = liveChannelKey(sd);
        const wishes = { ...none, chosen: new Map([[channel, sd]]) };
        const found = [hd, plain];
        expect(liveLines(found, wishes, new Set())).toEqual([hd]);
        expect(liveLines(found, wishes, new Set([channel]))).toEqual([sd]);
        expect(liveLineCounts(rows)).toEqual(
            new Map([
                [1, 1],
                [2, 2],
            ])
        );
        const versions = (of: typeof hd) =>
            liveChannelVersions(rows, liveChannelKey(of));
        expect(versions(hd)).toEqual([hd, plain]);
        expect(versions(hdElsewhere)).toEqual([hdElsewhere]);
        // A single row, then a channel the list does not have.
        expect(versions(alone)).toEqual([alone]);
        expect(versions(row(5, 'FR - ARTE'))).toEqual([]);
    });

    it('leaves a quality written before the name or joined by a slash', () => {
        expect(liveVersionName('|4K| TF1 HDR/UHD/4K')).toEqual({
            country: '',
            channel: 'tf1',
        });
        expect(liveVersionName('FR - M6 FHD/HEVC').channel).toBe('m6');
    });

    it('keeps what makes another channel: the hour, the number', () => {
        expect(liveVersionName('FR - TF1 +1 HD').channel).toBe('tf1 +1');
        expect(liveVersionName('FR - CANAL+ SPORT 360 HD').channel).toBe(
            'canal+ sport 360'
        );
        expect(liveVersionName('FR - BEIN SPORTS 1 HD').channel).not.toBe(
            liveVersionName('FR - BEIN SPORTS 2 HD').channel
        );
    });

    it('never takes a channel’s own name for a country', () => {
        expect(liveVersionName('TF1 - INFO HD')).toEqual({
            country: '',
            channel: 'tf1 - info',
        });
        expect(liveVersionName('HD')).toEqual({ country: '', channel: 'hd' });
        expect(liveVersionName(null)).toEqual({ country: '', channel: '' });
    });

    it('tells an HEVC stream by its name', () => {
        expect(isHevcName('FR - FRANCE 2 HEVC')).toBe(true);
        expect(isHevcName('FR - M6 FHD/H265')).toBe(true);
        expect(isHevcName('FR - FRANCE 2 FHD ◉')).toBe(false);
        expect(isHevcName('FR - CHEVAL TV')).toBe(false);
    });

    it('splits a channel’s versions by country, its own guide first', () => {
        const be = version(1, 'BE - FRANCE 2 HD', 'France2.fr');
        const fr = version(2, 'FR - FRANCE 2 FHD ◉', 'France2.fr');
        const frHevc = version(3, 'FR - FRANCE 2 HEVC', 'france2.FR');
        const af = version(4, 'AF - FRANCE 2');
        const beUhd = version(5, 'BE - FRANCE 2 UHD');
        const copyOfBe = version(1, 'BE - FRANCE 2 HD', 'France2.fr');
        const other = version(6, 'FR - FRANCE 3 HD', 'France3.fr');
        const rows = [af, be, other, fr, frHevc, beUhd, copyOfBe];
        const index = indexLiveVersions(rows);

        // C330 b: France's on Belgium's guide are Belgium's channel.
        expect(liveVersionsOf(be, index)).toEqual({
            sameCountry: [beUhd],
            frenchOnGuide: [fr, frHevc],
            otherCountries: [af],
        });
        expect(liveVersionsOf(fr, index)).toEqual({
            sameCountry: [frHevc],
            frenchOnGuide: [],
            otherCountries: [be, af, beUhd],
        });
    });

    it('takes France’s rows on a French-speaking channel’s guide for that channel, under any name, never another hour (C330 b)', () => {
        // Hugo's provider's names and guides (a copy of his base, 3 Dec 2026).
        const beClub = version(1, 'BE - CINE+ CLUB HD', 'cineplusclub.fr');
        const frFestival = version(
            2,
            'FR - CINE+ FESTIVAL FHD',
            'CinePlusClub.fr'
        );
        const frClub = version(3, 'FR - CINÉ+ CLUB HEVC', 'cineplusclub.fr');
        const beTeletoon = version(4, 'BE - TELETOON+ HD', 'teletoonplus.fr');
        const frTeletoonLater = version(
            5,
            'FR - TÉLÉTOON +1 HEVC',
            'teletoonplus.fr'
        );
        const frTeletoon = version(6, 'FR - TÉLÉTOON HEVC', 'teletoonplus.fr');
        const cafrSeasons = version(7, 'CAFR - Seasons HD', 'seasons.fr');
        const frSeasons = version(8, 'FR - SEASONS FHD', 'seasons.fr');
        const index = indexLiveVersions([
            beClub,
            frFestival,
            frClub,
            beTeletoon,
            frTeletoonLater,
            frTeletoon,
            cafrSeasons,
            frSeasons,
        ]);

        // Its own name first, accents aside; the renamed one after.
        expect(liveVersionsOf(beClub, index).frenchOnGuide).toEqual([
            frClub,
            frFestival,
        ]);
        expect(liveVersionsOf(beTeletoon, index).frenchOnGuide).toEqual([
            frTeletoon,
        ]);
        expect(
            liveWorkingVersion(
                beTeletoon,
                index,
                (row) => row === frTeletoonLater
            )
        ).toBeNull();
        expect(liveWorkingVersion(cafrSeasons, index, () => true)).toBe(
            frSeasons
        );
        expect(
            liveWorkingVersion(beClub, index, (row) => row === frFestival)
        ).toBe(frFestival);
        // Never the other way: France's channel keeps C236 a.
        expect(liveVersionsOf(frFestival, index).frenchOnGuide).toEqual([]);
        expect(
            liveWorkingVersion(frFestival, index, (row) => row === beClub)
        ).toBeNull();
    });

    it('never joins two languages on one guide, nor a channel without a guide or a country (C330 b)', () => {
        const ca = version(1, 'CA - NATIONAL GEOGRAPHIC HD', 'natgeo.ca');
        const cafr = version(2, 'CAFR - NATIONAL GEOGRAPHIC', 'natgeo.ca');
        const frOnCa = version(3, 'FR - NAT GEO', 'natgeo.ca');
        const beNoGuide = version(4, 'BE - FRANCE 2 HD');
        const frNoGuide = version(5, 'FR - FRANCE 2');
        const noCountry = version(6, 'TF1 - INFO HD', 'tf1info.fr');
        const frTf1Info = version(7, 'FR - LCI', 'tf1info.fr');
        const index = indexLiveVersions([
            ca,
            cafr,
            frOnCa,
            beNoGuide,
            frNoGuide,
            noCountry,
            frTf1Info,
        ]);

        // English Canada is no French-speaking country.
        expect(liveVersionsOf(ca, index).frenchOnGuide).toEqual([]);
        expect(liveWorkingVersion(ca, index, () => true)).toBeNull();
        // French Canada takes France's only, never English Canada's.
        expect(liveVersionsOf(cafr, index).frenchOnGuide).toEqual([frOnCa]);
        expect(liveWorkingVersion(cafr, index, (row) => row === ca)).toBeNull();
        expect(liveVersionsOf(beNoGuide, index).frenchOnGuide).toEqual([]);
        expect(liveVersionsOf(noCountry, index).frenchOnGuide).toEqual([]);
    });

    it('never joins one name in two countries into one channel', () => {
        const lux = version(1, 'LUX - RTL HD');
        const de = version(2, 'DE - RTL HD', 'RTL.de');
        const index = indexLiveVersions([lux, de]);

        expect(liveWorkingVersion(lux, index, () => true)).toBeNull();
        expect(liveVersionsOf(lux, index).otherCountries).toEqual([de]);
    });

    it('finds the version that plays in the same country, in the list’s order', () => {
        const muted = version(1, 'NL - BOOMERANG HD', 'nl.Boomerang');
        const silentToo = version(2, 'NL - BOOMERANG', 'Boomerang.nl');
        const plays = version(3, 'NL - BOOMERANG FHD');
        const playsElsewhere = version(4, 'BE - BOOMERANG HD');
        const index = indexLiveVersions([
            muted,
            playsElsewhere,
            silentToo,
            plays,
        ]);
        const works = (row: { xtream_id: number }) =>
            row.xtream_id === 3 || row.xtream_id === 4;

        expect(liveWorkingVersion(muted, index, works)).toBe(plays);
        expect(
            liveWorkingVersion(muted, index, (row) => row.xtream_id === 4)
        ).toBeNull();
    });

    it('never takes a section title for a channel’s version', () => {
        // Hugo's provider: « ##### JO - JORDAN ##### » files « JO - JORDAN HD ».
        const title = version(1, '##### JO - JORDAN #####');
        const channel = version(2, 'JO - JORDAN HD');
        const twin = version(3, 'JO - JORDAN');
        const index = indexLiveVersions([title, channel, twin]);

        expect(liveVersionsOf(channel, index).sameCountry).toEqual([twin]);
        expect(liveVersionsOf(title, index).sameCountry).toEqual([]);
        expect(index.byId.has('1')).toBe(false);
        // With a guide it is a channel (idea 7): it stays.
        const guided = version(4, '##### JO - JORDAN #####', 'Jordan.jo');
        expect(
            liveVersionsOf(channel, indexLiveVersions([guided, channel]))
                .sameCountry
        ).toEqual([guided]);
    });
});
