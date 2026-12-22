export const MINI_PARKING_CLASS = 'mini-parking';
const PARKING_STYLE =
    'position:fixed;inset:0;z-index:90;pointer-events:none;margin:0;padding:0';

/** Where the small player waits, under `body`, out of its sheet's page. */
export function createMiniParking(doc: Document): HTMLElement {
    const parking = doc.createElement('div');
    parking.className = MINI_PARKING_CLASS;
    parking.setAttribute('style', PARKING_STYLE);
    doc.body.appendChild(parking);
    return parking;
}
