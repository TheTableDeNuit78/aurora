/**
 * C426 B, 3R-FIREBASE-TITRES-ETRANGERS-F5 (the 5's night decision, 9 Dec 2026,
 * on Hugo's « tu prends des decisions cette nuit », 03:01; his 02:30: « les
 * titres etrangers ne sont pas envoye vers l'autre pc […] faudrait faire pour
 * toutes les langues »): the settings both PCs share. Every other setting
 * stays each PC's own once it has some (T3, `backup-kind-setting.ts`); these
 * follow the latest change made on either PC, so a favourite or a resume of
 * another language shows — or hides — alike on both. The base takes them
 * from the backup over its own (unless its own change is newer and not sent
 * yet); the window takes them from the base, at its start and when heard.
 */
export const SHARED_APP_SETTINGS: readonly string[] = ['showFrenchContentOnly'];
