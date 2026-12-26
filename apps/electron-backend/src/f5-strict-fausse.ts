// JETABLE, jamais sur master (la 5, 26 déc. 2026) : trois erreurs exprès que seul « strict » voit (l. 4, 5 et 6).
const f5Liste: string[] = [];
export const f5Trouve = (mot: string) => f5Liste.find((x) => x === mot);
export const f5Longueur = (mot: string) => (f5Trouve(mot)).length;
export function f5SansType(x) { return String(x); }
export function f5Parfois(x: number) { if (x > 1) return 'oui'; }
