import type { ExtensionDef } from './types';
import { gladnod } from './defs/gladnod';
import { touch } from './defs/touch';
import { vane } from './defs/vane';

/** Every extension, in the order shown. Add a new one here (one import, one entry). */
export const EXTENSIONS: ExtensionDef[] = [touch, vane, gladnod];

export const extensionById = (id: string): ExtensionDef | undefined =>
  EXTENSIONS.find((e) => e.id === id);
