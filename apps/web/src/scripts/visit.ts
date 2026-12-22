import { countedPath } from '../lib/visits/paths';

/*
 * Counts a visit of a public page for the owner's funnel (/admin/funnel). No cookie and nothing
 * kept in the browser. A script and not the server, because most public pages are static files.
 */
if (countedPath(location.pathname)) {
  navigator.sendBeacon?.(
    '/api/visit',
    JSON.stringify({ p: location.pathname, r: document.referrer, q: location.search }),
  );
}
