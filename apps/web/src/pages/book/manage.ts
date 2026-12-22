import type { APIRoute } from 'astro';
import { bookPage, manageBlock } from '../../lib/slot/page';

export const prerender = false;

export const GET: APIRoute = () => bookPage('Your booking', manageBlock);
