import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The old Home page's words (accueil.md 594-614; `HomePage.tsx:622-646`,
// `:731-738`), said true of ours: « Vider » takes the titles off the Home page
// only, the history keeps them all (C137 b, Hugo, 25 Nov 2026 at 15:52).
describe('the Home page, in the old one’s words', () => {
    const read = (file: string) =>
        readFileSync(resolve(__dirname, file), 'utf8');
    const i18n = (lang: string) =>
        JSON.parse(
            readFileSync(
                resolve(
                    __dirname,
                    `../../../../../../../apps/web/src/assets/i18n/${lang}.json`
                ),
                'utf8'
            )
        ).WORKSPACE.DASHBOARD as Record<string, string>;
    const fr = i18n('fr');
    const en = i18n('en');

    it('calls the row button « Vider », its question « Retirer de ton accueil »', () => {
        expect(fr['CLEAR_ROW']).toBe('Vider');
        expect(fr['CLEAR_ROW_CONFIRM']).toBe('Retirer');
        expect(fr['CLEAR_CONTINUE_WATCHING_TITLE']).toBe(
            'Retirer de ton accueil'
        );
        expect(fr['CLEAR_LIVE_TITLE']).toBe('Retirer de ton accueil');
        expect(fr['CLEARED_TITLE']).toBe('Retiré de l’accueil');
        expect(en['CLEAR_ROW']).toBe('Clear');
        expect(en['CLEAR_ROW_CONFIRM']).toBe('Remove');
    });

    it('asks for one and for many, saying what leaves and what stays', () => {
        expect(fr['CLEAR_CONTINUE_WATCHING_MESSAGE_ONE']).toBe(
            'Retirer 1 titre commencé de ton accueil\u00a0? Il garde où tu en es\u00a0: la fiche et le lecteur reprennent au même endroit, et il revient ici dès que tu le relis.'
        );
        expect(fr['CLEAR_CONTINUE_WATCHING_MESSAGE_OTHER']).toBe(
            'Retirer {{count}} titres commencés de ton accueil\u00a0? Chacun garde où tu en es\u00a0: la fiche et le lecteur reprennent au même endroit, et il revient ici dès que tu le relis.'
        );
        expect(fr['CLEAR_LIVE_MESSAGE_ONE']).toBe(
            'Retirer 1 chaîne de ton accueil\u00a0? Elle reste dans ton Historique, et revient ici dès que tu la regardes.'
        );
        expect(fr['CLEAR_LIVE_MESSAGE_OTHER']).toBe(
            'Retirer {{count}} chaînes de ton accueil\u00a0? Elles restent dans ton Historique, et chacune revient ici dès que tu la regardes.'
        );
        for (const key of [
            'CLEAR_CONTINUE_WATCHING_MESSAGE_ONE',
            'CLEAR_CONTINUE_WATCHING_MESSAGE_OTHER',
            'CLEAR_LIVE_MESSAGE_ONE',
            'CLEAR_LIVE_MESSAGE_OTHER',
        ]) {
            expect(en[key]).toMatch(/ from your Home\? /);
            expect(en[key]).not.toMatch(/your history\?/);
        }
        for (const key of [
            'CLEAR_CONTINUE_WATCHING_HINT',
            'CLEAR_LIVE_HINT',
            'CLEAR_CONTINUE_WATCHING_MESSAGE_ONE',
            'CLEAR_CONTINUE_WATCHING_MESSAGE_OTHER',
            'CLEAR_LIVE_MESSAGE_ONE',
            'CLEAR_LIVE_MESSAGE_OTHER',
        ]) {
            // Nothing leaves the history any more.
            expect(fr[key]).not.toMatch(/de ton historique/);
        }
        // The one-key messages are gone: nothing reads them any more.
        expect(fr['CLEAR_LIVE_MESSAGE']).toBeUndefined();
        expect(en['CLEAR_CONTINUE_WATCHING_MESSAGE']).toBeUndefined();
    });

    it('gives « Vider » its bubble on both rows', () => {
        expect(fr['CLEAR_CONTINUE_WATCHING_HINT']).toBe(
            'Retire ces titres de l’accueil\u00a0; chacun garde où tu en es'
        );
        expect(fr['CLEAR_LIVE_HINT']).toBe(
            'Retire ces chaînes de l’accueil\u00a0; elles restent dans ton Historique'
        );
        const page = read('workspace-dashboard-rails.component.html');
        expect(page).toMatch(
            /\[clearAllHint\]="\s*'WORKSPACE\.DASHBOARD\.CLEAR_CONTINUE_WATCHING_HINT'/
        );
        expect(page).toMatch(
            /\[clearAllHint\]="\s*'WORKSPACE\.DASHBOARD\.CLEAR_LIVE_HINT'/
        );
    });

    it('names the showcase as the old one: carrousel, its pause, its thumbnails', () => {
        expect(fr['HERO_ROLE_CAROUSEL']).toBe('carrousel');
        expect(fr['HERO_PAUSE']).toBe('Arrêter le défilement des titres');
        expect(fr['HERO_PLAY']).toBe('Reprendre le défilement des titres');
        expect(fr['HERO_THUMBNAILS_LABEL']).toBe('Titres à la une');
        expect(fr['HERO_SHOW_SLIDE']).toBe(
            'Titre {{index}} sur {{count}}\u00a0: {{title}}'
        );
        expect(en['HERO_SHOW_SLIDE']).toBe(
            'Title {{index}} of {{count}}: {{title}}'
        );
        const hero = read('dashboard-hero.component.html');
        // The bubble and the name of the round button are the same words.
        expect(hero).toMatch(
            /\[attr\.title\]="\s*\(userPaused\(\)\s*\? 'WORKSPACE\.DASHBOARD\.HERO_PLAY'\s*: 'WORKSPACE\.DASHBOARD\.HERO_PAUSE'/
        );
        expect(hero).toMatch(
            /class="hero__dots"[\s\S]*?'WORKSPACE\.DASHBOARD\.HERO_THUMBNAILS_LABEL'/
        );
        expect(hero).toMatch(
            /'WORKSPACE\.DASHBOARD\.HERO_SHOW_SLIDE'\s*\| translate\s*: \{\s*index: thumbnail\.place \+ 1,\s*count: thumbnails\.count\(\),\s*title: thumbnail\.title,/
        );
    });
});
