import { petitsFauxRange } from './petits-faux-range';
import { petitsFauxNombre } from './petits-faux-type';

describe('petits-faux-type', () => {
    it('lit les deux fichiers', () => {
        expect(petitsFauxNombre).toBeTruthy();
        expect(petitsFauxRange.a).toBe(1);
    });
});
