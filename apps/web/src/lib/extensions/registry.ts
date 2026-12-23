import type { ExtensionDef } from './types';
import { circle } from './defs/circle';
import { gladnod } from './defs/gladnod';
import { google } from './defs/google';
import { quote } from './defs/quote';
import { slot } from './defs/slot';
import { telegram } from './defs/telegram';
import { touch } from './defs/touch';
import { transplant } from './defs/transplant';
import { vane } from './defs/vane';

/** Every extension, in the order shown. Add a new one here (one import, one entry). */
export const EXTENSIONS: ExtensionDef[] = [
  touch,
  transplant,
  slot,
  quote,
  circle,
  google,
  telegram,
  vane,
  gladnod,
];

export const extensionById = (id: string): ExtensionDef | undefined =>
  EXTENSIONS.find((e) => e.id === id);
