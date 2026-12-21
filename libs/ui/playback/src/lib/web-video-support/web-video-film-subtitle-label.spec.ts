import type { AudioRelaySubtitleTrack } from '@iptvnator/shared/interfaces';
import {
    elementLocale,
    filmSubtitleLabel,
    filmSubtitleLanguage,
} from './web-video-film-subtitle-label';

/**
 * 3R-TEL-SOUS-TITRES-EMBLEE-F5: the name of a film subtitle track — ⚙'s line
 * before the relay and the relay's track carry the same one. The naming moved
 * here from `web-video-film-subtitles.ts` without a test of its own: Stryker
 * (9 Dec 2026) found every branch below unchecked.
 */
function track(language: unknown, title: unknown): AudioRelaySubtitleTrack {
    return { index: 2, language, title } as AudioRelaySubtitleTrack;
}

describe('elementLocale', () => {
    function videoIn(lang: string): HTMLVideoElement {
        const page = document.implementation.createHTMLDocument('');
        page.documentElement.lang = lang;
        return page.createElement('video');
    }

    it('reads the interface language from <html lang>, trimmed', () => {
        expect(elementLocale(videoIn(' fr '))).toBe('fr');
    });

    it('says English when <html lang> is empty or blank', () => {
        expect(elementLocale(videoIn(''))).toBe('en');
        expect(elementLocale(videoIn('   '))).toBe('en');
    });

    it('says English when the page cannot be read', () => {
        const video = {
            get ownerDocument(): Document {
                throw new Error('detached');
            },
        } as unknown as HTMLVideoElement;
        expect(elementLocale(video)).toBe('en');
    });
});

describe('filmSubtitleLanguage', () => {
    it('turns the film code into a tag, spaces ignored', () => {
        expect(filmSubtitleLanguage(track(' fre ', ''))).toBe('fr');
        expect(filmSubtitleLanguage(track('pt_br', ''))).toBe('pt-BR');
    });

    it('has no tag without a language', () => {
        expect(filmSubtitleLanguage(track(undefined, 'SDH'))).toBe('');
        expect(filmSubtitleLanguage(track('und', ''))).toBe('');
    });
});

describe('filmSubtitleLabel', () => {
    const label = (language: unknown, title: unknown, locale = 'fr') =>
        filmSubtitleLabel(track(language, title), locale);

    it('names the language in the interface words', () => {
        expect(label('fre', '')).toBe('Français');
        expect(label('eng', '', 'en')).toBe('English');
        expect(label(' eng ', '')).toBe('Anglais');
    });

    it('adds its own title when it says more, trimmed', () => {
        expect(label('eng', ' SDH ')).toBe('Anglais · SDH');
        expect(label('fre', 'Forcés')).toBe('Français · Forcés');
    });

    it('never says the language twice, whatever words the title uses (3R-NOMS-PISTES-REDITE-F5)', () => {
        // Before: « Français SDH » kept whole, « Français · French SDH - SubRip ».
        expect(label('fre', 'Français SDH')).toBe('Français · SDH');
        expect(label('fre', 'FRANÇAIS (forcés)')).toBe('Français · Forcés');
        expect(label('fre', 'French SDH - SubRip')).toBe('Français · SDH');
        expect(label('eng', 'Inglés [Completos]')).toBe('Anglais · Completos');
        expect(label('spa', 'Castellano [Forzados]')).toBe(
            'Espagnol · Castellano [Forzados]'
        );
        expect(label('eng', 'English - SubRip')).toBe('Anglais');
    });

    it('drops the format of a track without a language too', () => {
        expect(label('', 'Director commentary - SRT')).toBe(
            'Director commentary'
        );
        expect(label('', 'SubRip')).toBe('');
    });

    it('drops a title that only names the language', () => {
        for (const title of ['fre', 'FR', 'French', 'français', 'Fr']) {
            expect(label('fre', title)).toBe('Français');
        }
        expect(label('pt-BR', 'pt')).toBe('Portugais brésilien');
    });

    it('drops the names a muxer or a counter gives every track', () => {
        for (const title of [
            'VideoHandle',
            'SubtitleHandler',
            'GPAC ISO Subtitle Handler',
            'Subtitle',
            'Subtitles',
            'Sub',
            'Subs',
            'Caption',
            'Captions',
            'Track 3',
            'Piste',
            'Sous-titre',
            'Sous-titres',
            'SubtitleTrack',
            'Subtitle track 2',
            'Subtitle2',
        ]) {
            expect(label('eng', title)).toBe('Anglais');
        }
    });

    it('keeps a real title that only looks like those names', () => {
        for (const title of [
            'Handled lines',
            'Forced subtitles',
            'Subtitles for the deaf',
            'Track commentary',
        ]) {
            expect(label('eng', title)).toBe(`Anglais · ${title}`);
        }
    });

    it('names a track without a language by its own title, else nothing', () => {
        expect(label('', 'Director commentary')).toBe('Director commentary');
        expect(label(undefined, undefined)).toBe('');
        expect(label('und', 'Subtitle')).toBe('');
    });

    it('reads a missing title as none', () => {
        expect(label('fre', undefined)).toBe('Français');
        expect(label('fre', 42)).toBe('Français');
    });

    it('shows the code itself when no name is known for it, trimmed', () => {
        expect(label(' zz ', '')).toBe('zz');
    });
});
