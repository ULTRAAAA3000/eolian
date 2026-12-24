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
import { d011 } from './d011-ai-crawlers';
import { d012 } from './d012-llms-txt';
import { d013 } from './d013-page-facts';
import { d014 } from './d014-readable';
import { d015 } from './d015-markdown';
import { d016 } from './d016-security-headers';

/** Registry order is report order. Add rules here. */
export const defaultRules: Rule[] = [
  d001,
  d002,
  d003,
  d004,
  d005,
  d006,
  d007,
  d008,
  d009,
  d010,
  d011,
  d012,
  d013,
  d014,
  d015,
  d016,
];

export {
  d001,
  d002,
  d003,
  d004,
  d005,
  d006,
  d007,
  d008,
  d009,
  d010,
  d011,
  d012,
  d013,
  d014,
  d015,
  d016,
};
