/** Registry used by the local preview page. Add new emails here. */
import { renderConfirmationEmail } from './confirmation';
import type { RenderedEmail } from './layout';
import { renderWelcomeEmail } from './welcome';

export const EMAIL_PREVIEWS: Record<string, (siteUrl: string) => RenderedEmail> = {
  confirmation: (siteUrl) =>
    renderConfirmationEmail({
      siteUrl,
      confirmUrl: `${siteUrl}/api/waitlist/confirm?t=PREVIEWTOKENPREVIEWTOKENPREVIEWTOKEN0123456`,
      unsubscribeUrl: `${siteUrl}/unsubscribe?t=PREVIEWTOKENPREVIEWTOKENPREVIEWTOKEN0123456`,
    }),
  welcome: (siteUrl) =>
    renderWelcomeEmail({
      siteUrl,
      unsubscribeUrl: `${siteUrl}/unsubscribe?t=PREVIEWTOKENPREVIEWTOKENPREVIEWTOKEN0123456`,
    }),
};
