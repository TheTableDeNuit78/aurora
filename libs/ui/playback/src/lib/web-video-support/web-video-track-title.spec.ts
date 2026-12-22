import { trackLanguageNames } from './web-video-native-audio-tracks';
import { cleanTrackTitle, ownSubtitleTitle } from './web-video-track-title';

/**
 * 3R-NOMS-PISTES-REDITE-F5 (9 Dec 2026): « Un Noël à couper le souffle
 * (2026) » names its tracks « French - AAC LC 2.0 @ 128 kb/s », « English -
 * AAC LC 2.0 @ 128 kb/s », « French SDH - SubRip »; the menus read
 * « Français · French SDH - SubRip ». The titles below are the provider's
 * own (`notes/fenetre-5-sous-titres-emblee/sonde-*.txt`, `PLAN.md`).
 */
function names(language: string, locale = 'fr'): string[] {
    const tag =
        language === 'fre'
            ? 'fr'
            : language === 'eng'
              ? 'en'
              : language === 'spa'
                ? 'es'
                : language;
    return trackLanguageNames(language, tag, locale);
}

describe('cleanTrackTitle', () => {
    it("takes the provider's format and language name out of its titles", () => {
        expect(
            cleanTrackTitle('French - AAC LC 2.0 @ 128 kb/s', names('fre'))
        ).toBe('');
        expect(
            cleanTrackTitle('English - AAC LC 2.0 @ 128 kb/s', names('eng'))
        ).toBe('');
        expect(cleanTrackTitle('French SDH - SubRip', names('fre'))).toBe(
            'SDH'
        );
        expect(cleanTrackTitle('Castellano E-AC3 5.1', names('spa'))).toBe(
            'Castellano 5.1'
        );
        expect(cleanTrackTitle('Latino', names('spa'))).toBe('Latino');
        expect(cleanTrackTitle('Castellano [Forzados]', names('spa'))).toBe(
            'Castellano [Forzados]'
        );
        expect(cleanTrackTitle('Inglés', names('eng'))).toBe('');
        expect(cleanTrackTitle('Inglés [Completos]', names('eng'))).toBe(
            'Completos'
        );
    });

    it('knows the language by any of its names, without accents nor case', () => {
        for (const title of [
            'fre',
            'FR',
            'French',
            'FRANÇAIS',
            'francais',
            'Französisch',
            'Francés',
            'Francese',
        ]) {
            expect(cleanTrackTitle(title, names('fre'))).toBe('');
        }
        // A name of several words goes whole; one of its words alone too.
        expect(cleanTrackTitle('Portugais brésilien', names('pt-BR'))).toBe('');
        expect(
            cleanTrackTitle('Brazilian Portuguese SDH', names('pt-BR'))
        ).toBe('SDH');
        // The interface's own words: a Dutch interface says « Engels ».
        expect(
            cleanTrackTitle('Engels', trackLanguageNames('eng', 'en', 'nl'))
        ).toBe('');
        expect(cleanTrackTitle('Engels', names('eng'))).toBe('Engels');
    });

    it("leaves another language's name, and a word that only contains the name", () => {
        expect(cleanTrackTitle('French commentary', names('eng'))).toBe(
            'French commentary'
        );
        expect(cleanTrackTitle('TRUEFRENCH', names('fre'))).toBe('TRUEFRENCH');
        expect(cleanTrackTitle('French-Canadian', names('fre'))).toBe(
            'French-Canadian'
        );
        expect(cleanTrackTitle('Frenchy', names('fre'))).toBe('Frenchy');
    });

    it('keeps the surround a format states, never the stereo nor the rates', () => {
        for (const [title, kept] of [
            ['AC3 5.1', '5.1'],
            ['DTS-HD MA 7.1 @ 3 456 kb/s', '7.1'],
            ['Dolby Digital Plus 5.1', '5.1'],
            ['TrueHD Atmos 7.1', 'Atmos 7.1'],
            ['DD+ 5.1 640 kbps', '5.1'],
            ['EAC3 6.1', '6.1'],
            ['AAC 2.0', ''],
            ['HE-AAC v2 Stereo', ''],
            ['AAC-LC Mono 96kbps', ''],
            ['FLAC 2.0 48 kHz 24-bit', ''],
            ['PCM 1.0', ''],
            ['AC-3 448', ''],
            ['E-AC-3', ''],
            ['DDP', ''],
            ['DD', ''],
            ['DTS', ''],
            ['DTS-HD HRA', ''],
            ['True HD', ''],
            ['Opus', ''],
            ['MP3', ''],
            ['MP2', ''],
            ['LPCM', ''],
            ['Vorbis', ''],
            ['Stéréo', ''],
            ['Dolby', ''],
            ['Dolby Digital', ''],
        ]) {
            expect(cleanTrackTitle(title, [])).toBe(kept);
        }
    });

    it('takes every subtitle format out', () => {
        for (const title of [
            'SubRip',
            'Sub Rip',
            'SRT',
            'ASS',
            'SSA',
            'PGS',
            'HDMV PGS',
            'VobSub',
            'WebVTT',
            'VTT',
        ]) {
            expect(cleanTrackTitle(`SDH - ${title}`, [])).toBe('SDH');
        }
    });

    it('keeps a format word that is part of another word', () => {
        for (const title of [
            'Assassin commentary',
            'Monologue',
            'Ddr',
            'Sub-titles',
            'Commentary 2.05',
            'v2.0 notes',
        ]) {
            expect(cleanTrackTitle(title, [])).toBe(title);
        }
    });

    it('keeps the rest of a part from which a format went', () => {
        expect(cleanTrackTitle('Commentaires AAC 2', [])).toBe(
            'Commentaires 2'
        );
        expect(cleanTrackTitle('Director AC3 commentary', [])).toBe(
            'Director commentary'
        );
    });

    it('cuts a title at its separators only, and keeps the ones it keeps', () => {
        expect(cleanTrackTitle('SDH | AC3', [])).toBe('SDH');
        expect(cleanTrackTitle('SDH / SRT', [])).toBe('SDH');
        expect(cleanTrackTitle('SDH – SRT', [])).toBe('SDH');
        expect(cleanTrackTitle('SDH — SRT', [])).toBe('SDH');
        expect(cleanTrackTitle('Forced · SRT', [])).toBe('Forced');
        expect(cleanTrackTitle('Forced - SRT - Commentary', [])).toBe(
            'Forced - Commentary'
        );
        expect(cleanTrackTitle('AAC | Forced / Commentary', [])).toBe(
            'Forced / Commentary'
        );
        // No space around it, no cut: « E-AC3 », « Spider-Man ».
        expect(cleanTrackTitle('Spider-Man commentary', [])).toBe(
            'Spider-Man commentary'
        );
    });

    it('cleans the punctuation and brackets the words leave', () => {
        expect(cleanTrackTitle('FRANÇAIS (forcés)', names('fre'))).toBe(
            'Forcés'
        );
        expect(cleanTrackTitle('Forced (French)', names('fre'))).toBe('Forced');
        expect(cleanTrackTitle('SDH [English]', names('eng'))).toBe('SDH');
        expect(cleanTrackTitle('French, SDH', names('fre'))).toBe('SDH');
        expect(cleanTrackTitle('SDH, French', names('fre'))).toBe('SDH');
        expect(cleanTrackTitle('French: SDH', names('fre'))).toBe('SDH');
        expect(cleanTrackTitle('SDH @ AAC', [])).toBe('SDH');
        expect(cleanTrackTitle('+ SDH + AAC', [])).toBe('SDH');
        expect(cleanTrackTitle('French (forced) (full)', names('fre'))).toBe(
            '(forced) (full)'
        );
    });

    it('starts with a capital only once words went, and never touches an untouched title', () => {
        expect(cleanTrackTitle('french forced', names('fre'))).toBe('Forced');
        expect(cleanTrackTitle('forced', names('fre'))).toBe('forced');
        expect(cleanTrackTitle('  forced  ', [])).toBe('forced');
        expect(cleanTrackTitle('commentary AAC', [])).toBe('Commentary');
        expect(cleanTrackTitle('commentary  long', [])).toBe(
            'commentary  long'
        );
    });

    it('leaves a title with nothing to take out as it was', () => {
        for (const title of [
            'Commentaires',
            'VFQ 5.1',
            'Québécois',
            '(Commentaires)',
            'Subtitle 3',
            'SoundHandler',
        ]) {
            expect(cleanTrackTitle(title, names('fre'))).toBe(title);
        }
        expect(cleanTrackTitle('', names('fre'))).toBe('');
    });

    it('takes names out of every part, and drops the parts they emptied', () => {
        expect(cleanTrackTitle('French - SDH - French', names('fre'))).toBe(
            'SDH'
        );
        expect(cleanTrackTitle('Français · SDH', names('fre'))).toBe('SDH');
        expect(cleanTrackTitle('Anglais · Completos', names('eng'))).toBe(
            'Completos'
        );
    });
});

/**
 * The edges Stryker 2 left alive (9 Dec 2026 at 12:07,
 * `notes/fenetre-5-noms-pistes/JUGEMENT-STRYKER-2.md`): each case below
 * kills one of them.
 */
describe('cleanTrackTitle — every spelling and every edge', () => {
    it('knows each spelling of a format', () => {
        for (const [title, kept] of [
            ['HEAAC', ''],
            ['HE-AAC', ''],
            ['HE-AACv2', ''],
            ['Dolby  Digital', ''],
            ['Dolby Digital  Plus', ''],
            ['DTS-HD HR', ''],
            ['HDMV', ''],
            ['SDH - Vob Sub', 'SDH'],
            ['SDH - Web VTT', 'SDH'],
            ['Commentaires AAC 2.0', 'Commentaires'],
        ]) {
            expect(cleanTrackTitle(title, [])).toBe(kept);
        }
    });

    it('takes every rate out of a part that keeps words', () => {
        for (const rate of [
            '3 456 kb/s',
            '1.25 Mb/s',
            '640 bps',
            '128 bit/s',
            '48000 Hz',
            '24 bit',
        ]) {
            expect(cleanTrackTitle(`Commentaires ${rate}`, [])).toBe(
                'Commentaires'
            );
        }
    });

    it('cuts at a separator however many spaces surround it', () => {
        expect(cleanTrackTitle('French -  SDH', names('fre'))).toBe('SDH');
        expect(cleanTrackTitle('SDH  - French', names('fre'))).toBe('SDH');
    });

    it('takes a name of several words only when all its words are there', () => {
        expect(cleanTrackTitle('Portugais SDH', names('pt-BR'))).toBe('SDH');
        expect(cleanTrackTitle('SDH Portugais', names('pt-BR'))).toBe('SDH');
        // the longest name first, whatever order the caller gives
        expect(
            cleanTrackTitle('Portugais brésilien SDH', [
                'portugais',
                'portugais brésilien',
            ])
        ).toBe('SDH');
        // an empty name never takes a word; a padded one is still a name
        expect(cleanTrackTitle('French SDH', ['', 'French'])).toBe('SDH');
        expect(cleanTrackTitle('French SDH', [' French '])).toBe('SDH');
    });

    it('cleans what the name leaves inside the title too', () => {
        expect(cleanTrackTitle('SDH, French, Forced', names('fre'))).toBe(
            'SDH, Forced'
        );
        expect(cleanTrackTitle('SDH (French) Forced', names('fre'))).toBe(
            'SDH Forced'
        );
        expect(cleanTrackTitle('French ( forced )', names('fre'))).toBe(
            'Forced'
        );
        expect(cleanTrackTitle('French --SDH--', names('fre'))).toBe('SDH');
    });

    it('unwraps only brackets that hold the whole rest', () => {
        expect(cleanTrackTitle('French SDH [Completos]', names('fre'))).toBe(
            'SDH [Completos]'
        );
        expect(cleanTrackTitle('French [Completos] SDH', names('fre'))).toBe(
            '[Completos] SDH'
        );
    });

    it('keeps a part that is only a number, and a word that only looks like a surround', () => {
        expect(cleanTrackTitle('Commentaires - 2', [])).toBe(
            'Commentaires - 2'
        );
        expect(cleanTrackTitle('AC3 Atmosphère 2', [])).toBe('Atmosphère 2');
        expect(cleanTrackTitle('AC3 Panatmos 2', [])).toBe('Panatmos 2');
    });
});

describe('trackLanguageNames', () => {
    it('has no names without a language', () => {
        expect(trackLanguageNames('', '', 'fr')).toEqual([]);
        expect(trackLanguageNames('und', '', 'fr')).toEqual([]);
    });

    it('holds the codes and the names in the usual languages', () => {
        const french = trackLanguageNames(' fre ', 'fr', 'fr').map((name) =>
            name.toLowerCase()
        );
        for (const name of [
            'fre',
            'fr',
            'français',
            'french',
            'francés',
            'französisch',
            'francese',
            'francês',
        ]) {
            expect(french).toContain(name);
        }
        expect(new Set(french).size).toBe(french.length);
    });

    it("names the language in the interface's words and in its own", () => {
        expect(
            trackLanguageNames('jpn', 'ja', 'nl').map((name) =>
                name.toLowerCase()
            )
        ).toEqual(expect.arrayContaining(['japans', '日本語', 'japanese']));
    });

    it('holds the names of the base language of a regional tag', () => {
        expect(
            trackLanguageNames('pt-BR', 'pt-BR', 'fr').map((name) =>
                name.toLowerCase()
            )
        ).toEqual(
            expect.arrayContaining([
                'pt-br',
                'pt',
                'portugais brésilien',
                'portugais',
                'brazilian portuguese',
                'portuguese',
            ])
        );
    });
});

describe('ownSubtitleTitle', () => {
    it('drops a placeholder, after cleaning too', () => {
        for (const title of [
            'Subtitle',
            'Subs 2',
            'Sous-titres',
            'Captions',
            'Text',
            'Texte 3',
            'Track 1',
            'Piste',
            'Subtitle track 2',
            'GPAC ISO Subtitle Handler',
            'Subtitle - SRT',
            'English Subtitles',
        ]) {
            expect(ownSubtitleTitle(title, names('eng'))).toBe('');
        }
    });

    it('keeps a real title, cleaned', () => {
        expect(ownSubtitleTitle('French SDH - SubRip', names('fre'))).toBe(
            'SDH'
        );
        expect(ownSubtitleTitle('Forced subtitles', names('eng'))).toBe(
            'Forced subtitles'
        );
        expect(ownSubtitleTitle('', names('eng'))).toBe('');
    });
});
