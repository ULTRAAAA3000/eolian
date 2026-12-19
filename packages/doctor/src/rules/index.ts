import type { Rule } from '../types';
import { d001 } from './d001-domain-status';
import { d002 } from './d002-nameservers';
import { d003 } from './d003-address-records';
import { d004 } from './d004-apex-cname';
import { d005 } from './d005-caa';
import { d006 } from './d006-www-redirect';
import { d007 } from './d007-ssl';
import { d008 } from './d008-email';
import { d009 } from './d009-noindex';
import { d010 } from './d010-provider';

/** Registry order is report order. Add rules here. */
export const defaultRules: Rule[] = [d001, d002, d003, d004, d005, d006, d007, d008, d009, d010];

export { d001, d002, d003, d004, d005, d006, d007, d008, d009, d010 };
