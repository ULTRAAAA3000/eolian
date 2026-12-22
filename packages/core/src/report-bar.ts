/**
 * A one-line "report abuse" footer for unclaimed sites, added when a page is served. It sits in
 * the normal flow at the end of the page, so it covers nothing. Claimed sites have an owner
 * behind them and are left untouched.
 */
export function injectReportBar(html: string, reportUrl: string): string {
  const href = reportUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const bar = `<div data-eolian-report style="all:initial!important;display:block!important;visibility:visible!important;opacity:1!important;clear:both;padding:10px 16px;background:#0b1020;color:#c9cfe0;font:13px/1.5 system-ui,sans-serif;text-align:center">Temporary site published with Eolian. <a href="${href}" target="_blank" rel="noopener" style="color:#fff;text-decoration:underline">Report abuse</a></div>`;
  const end = html.toLowerCase().lastIndexOf('</body>');
  return end === -1 ? html + bar : html.slice(0, end) + bar + html.slice(end);
}
