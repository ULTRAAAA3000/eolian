import type { ExtensionDef } from './types';
import { circle } from './defs/circle';
import { gladnod } from './defs/gladnod';
import { googleCalendar, googleSheets } from './defs/google';
import { quote } from './defs/quote';
import { slot } from './defs/slot';
import { telegram } from './defs/telegram';
import { touch } from './defs/touch';
import { transplant } from './defs/transplant';
import { vane } from './defs/vane';

/** Every extension, in the order shown. Add a new one here (one import, one entry). */
export const EXTENSIONS: ExtensionDef[] = [touch, transplant, slot, quote, circle, vane, gladnod];

export const extensionById = (id: string): ExtensionDef | undefined =>
  EXTENSIONS.find((e) => e.id === id);

/** The owner's own services, listed on the Connectors tab in this order. */
export const CONNECTORS: ExtensionDef[] = [googleCalendar, googleSheets, telegram];

export const connectorById = (id: string): ExtensionDef | undefined =>
  CONNECTORS.find((e) => e.id === id);
