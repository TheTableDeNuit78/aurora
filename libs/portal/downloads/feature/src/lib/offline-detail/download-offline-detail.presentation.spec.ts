import {
    boundedOfflinePeople,
    offlinePeopleAsCast,
    offlineRatingLabel,
} from './download-offline-detail.presentation';

it('writes a rating to one decimal, and none that is no score', () => {
    expect(offlineRatingLabel(5.538)).toBe('5.5');
    for (const none of [undefined, 0, -1, Number.POSITIVE_INFINITY])
        expect(offlineRatingLabel(none)).toBeNull();
});

describe('offline detail people presentation', () => {
    it('hands people to the shared cast row with the role as the character', () => {
        expect(
            offlinePeopleAsCast([
                {
                    name: 'Ada Actor',
                    role: 'Mara',
                    profileUrl: 'https://img/ada.jpg',
                },
                { name: 'Cora Creator', tmdbPersonId: 7 },
            ])
        ).toEqual([
            {
                name: 'Ada Actor',
                character: 'Mara',
                profileUrl: 'https://img/ada.jpg',
                tmdbPersonId: undefined,
            },
            {
                name: 'Cora Creator',
                character: undefined,
                profileUrl: null,
                tmdbPersonId: 7,
            },
        ]);
    });

    it('deduplicates people', () => {
        const people = boundedOfflinePeople([
            { tmdbPersonId: 7, name: 'Ada Actor', role: 'Lead' },
            { tmdbPersonId: 7, name: 'Ada Actor', role: 'Duplicate' },
            { tmdbPersonId: 8, name: 'Ada Actor', role: 'Lead' },
            { name: 'Ada Actor', role: 'Lead' },
            { name: 'Casey Guest', role: 'Pilot' },
            { name: 'Casey Guest', role: 'Pilot' },
            { name: 'Casey Guest', role: 'Captain' },
        ]);

        expect(people).toEqual([
            { tmdbPersonId: 7, name: 'Ada Actor', role: 'Lead' },
            { name: 'Casey Guest', role: 'Pilot' },
            { name: 'Casey Guest', role: 'Captain' },
        ]);
    });
});
