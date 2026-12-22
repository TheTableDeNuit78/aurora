describe('petits-faux-circulaire', () => {
    it('reste vert', () => {
        expect(1).toBe(1);
    });

    it('tombe sur un objet circulaire', () => {
        const boucle: Record<string, unknown> = { nom: 'boucle' };
        boucle['moi'] = boucle;
        expect(boucle).toEqual({ nom: 'autre' });
    });
});
