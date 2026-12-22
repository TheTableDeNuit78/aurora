/**
 * Loaded only when a QR code is in the address (`qr-pairing.ts`): the join
 * itself stays off the startup path, and the library is imported the usual
 * way (a library is never imported both lazily and eagerly).
 */
export { connectBrowserSourceServer } from '@iptvnator/services/source-sync';
