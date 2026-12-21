import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { searchEpisodes } from './episode-search';

function episode(season: number, num: number, title: string) {
    return {
        id: `${season}-${num}`,
        episode_num: num,
        title,
        season,
        container_extension: 'mkv',
        info: [],
        custom_sid: '',
        added: '',
        direct_source: '',
    } as XtreamSerieEpisode;
}

const seasons: Record<string, XtreamSerieEpisode[]> = {
    '1': [
        episode(1, 1, "L'Aube"),
        episode(1, 2, 'Sous la rivière'),
        episode(1, 3, 'Été indien'),
        episode(1, 10, 'Le dixième'),
        episode(1, 12, 'Le douzième'),
    ],
    '2': [episode(2, 1, 'Retour'), episode(2, 4, 'Le pont')],
};
const keys = ['1', '2'];

const found = (query: string) =>
    searchEpisodes(seasons, keys, query)?.map(
        ({ seasonKey, episode }) => `${seasonKey}:${episode.episode_num}`
    ) ?? null;

describe('searchEpisodes', () => {
    it('names nothing under two letters, nor with a word alone', () => {
        for (const query of [
            '',
            ' ',
            'a',
            '4',
            'e',
            'ep',
            'Épisode',
            'Saison',
            'season',
        ]) {
            expect(found(query)).toBeNull();
        }
    });

    it('finds an episode by its code, in any spelling', () => {
        for (const query of [
            's2e4',
            'S02E04',
            '2x04',
            '2x4',
            'saison 2 épisode 4',
            's2 ep 4',
        ]) {
            expect(found(query)).toEqual(['2:4']);
        }
        expect(found('1x03')).toEqual(['1:3']);
    });

    it('finds an episode number in every season, and only that number', () => {
        expect(found('e01')).toEqual(['1:1', '2:1']);
        expect(found('ep 1')).toEqual(['1:1', '2:1']);
        expect(found('e1')).toEqual(['1:1', '2:1']);
        expect(found('12')).toEqual(['1:12']);
    });

    it('follows a code still being typed', () => {
        expect(found('1x')).toEqual(['1:1', '1:2', '1:3', '1:10', '1:12']);
        expect(found('s02')).toEqual(['2:1', '2:4']);
    });

    it('finds a word of the title, accents and case ignored', () => {
        expect(found('AUBE')).toEqual(['1:1']);
        expect(found('ete ind')).toEqual(['1:3']);
        expect(found('rivière')).toEqual(['1:2']);
        expect(found('riviere')).toEqual(['1:2']);
        expect(found('nulle part')).toEqual([]);
    });

    it('looks for a word in the name the row shows, not in the series name the title repeats', () => {
        // Defect (k), the exe on 23 Nov 2026 at 04:22: « Claws S01E09
        // Ambroisie » shows « Ambroisie » beside « E09 », yet « claws »,
        // « aws » and « la » found all 40 episodes of Claws.
        const claws = {
            '1': [
                episode(1, 1, 'Claws S01E01 Le nouvel an'),
                episode(1, 3, 'Claws S01E03'),
                episode(1, 9, 'Claws S01E09 Ambroisie'),
                episode(1, 10, 'Claws S01E10 Avalanche'),
            ],
        };
        const inClaws = (query: string, seriesTitle = 'Claws') =>
            searchEpisodes(claws, ['1'], query, seriesTitle)?.map(
                ({ episode }) => episode.episode_num
            ) ?? null;

        expect(inClaws('claws')).toEqual([]);
        expect(inClaws('aws')).toEqual([]);
        expect(inClaws('la')).toEqual([10]);
        expect(inClaws('AMBROISIE')).toEqual([9]);
        expect(inClaws('nouvel an')).toEqual([1]);
        // A title that only repeated the name and the code (the row writes
        // « Épisode 3 ») is still found by its code.
        expect(inClaws('s1e3')).toEqual([3]);
        // The provider's form of the name, as a sheet passes it.
        expect(inClaws('claws', 'FR - Claws (2017)')).toEqual([]);
        expect(inClaws('ambroisie', 'FR - Claws (2017)')).toEqual([9]);
        // No series name known: the title as written, as before.
        expect(inClaws('claws', '')).toEqual([1, 3, 9, 10]);
    });

    it('gives each match its season, none in a flat collection', () => {
        expect(searchEpisodes(seasons, keys, 's2e4')?.[0].season).toBe(2);
        const flat = {
            '9': [
                { ...episode(9, 140, 'Le grand retour'), seasonUnknown: true },
            ],
        };
        expect(searchEpisodes(flat, ['9'], 'e140')?.[0].season).toBeNull();
        expect(searchEpisodes(flat, ['9'], 's9e140')).toEqual([]);
        expect(searchEpisodes(flat, ['9'], 'retour')).toHaveLength(1);
    });

    it('keeps the seasons in their order and stops at the limit', () => {
        expect(
            searchEpisodes(seasons, ['2', '1'], 'le')?.map(
                ({ seasonKey, episode }) =>
                    `${seasonKey}:${episode.episode_num}`
            )
        ).toEqual(['2:4', '1:10', '1:12']);
        const many = {
            '1': Array.from({ length: 70 }, (_, index) =>
                episode(1, index + 1, `Partie ${index + 1}`)
            ),
        };
        expect(searchEpisodes(many, ['1'], 'partie')).toHaveLength(60);
    });
});
