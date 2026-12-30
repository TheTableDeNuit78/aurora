/**
 * The reading half of the backup, for the app of the phone: a path of its own
 * (`@iptvnator/shared/firebase-backup/phone`), so scrypt never enters the
 * PC's bundle, nor the page's before Hugo asks for his backup.
 */
export * from './lib/phone/phone-crypto';
export * from './lib/phone/phone-heard';
export * from './lib/phone/phone-read';
