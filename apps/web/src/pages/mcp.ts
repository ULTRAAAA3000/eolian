import type { APIRoute } from 'astro';
import { handleMcpRequest } from '../lib/doctor/mcp';
import { getDoctorDeps } from '../lib/doctor/runtime';

export const prerender = false;

/** Public MCP endpoint (Streamable HTTP): https://eolian.app/mcp */
export const ALL: APIRoute = ({ request }) => handleMcpRequest(request, getDoctorDeps());
