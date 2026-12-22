/**
 * Tells the owner's own service (Slack, Discord, Zapier, anything that takes JSON) about a new
 * form message. `text` is what Slack shows, `content` what Discord shows. Visitor text is
 * escaped so it cannot mention everyone or disguise a link. Failures never reach the visitor.
 */

export interface WebhookMessage {
  siteName: string;
  form: string;
  fields: Record<string, string>;
  dashboardUrl: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function webhookBody(m: WebhookMessage) {
  const lines = [
    `New message on ${m.siteName} (${m.form})`,
    ...Object.entries(m.fields).map(
      ([k, v]) => `${k}: ${v.length > 500 ? `${v.slice(0, 500)}…` : v}`,
    ),
    m.dashboardUrl,
  ];
  const text = esc(lines.join('\n')).slice(0, 1900);
  return {
    text,
    content: text,
    allowed_mentions: { parse: [] },
    site: m.siteName,
    form: m.form,
    fields: m.fields,
    dashboardUrl: m.dashboardUrl,
  };
}

export async function sendWebhook(
  doFetch: typeof fetch,
  url: string,
  message: WebhookMessage,
): Promise<boolean> {
  try {
    const res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'Eolian-Forms/1.0' },
      body: JSON.stringify(webhookBody(message)),
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}
