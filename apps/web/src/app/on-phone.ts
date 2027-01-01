import { isTouchPhoneAnyWay } from '@iptvnator/workspace/shell/util';

/** The phone app, on a phone or a tablet: its own page says so. */
export const inPhoneApp = () => 'AuroraPhone' in window;

/** The phone app, or a phone's browser, held either way. */
export const onPhone = () => inPhoneApp() || isTouchPhoneAnyWay();
