/** The message the dashboard hands to an agent. It says which connector can do the job. */
export const handoffPrompt = (about: string, wish: string, connector: string): string =>
  `Using Eolian, on ${about}: ${wish}\n\n` +
  `This site is in my Eolian account, so use the signed-in connector (${connector}). ` +
  `If Eolian asks for a site_token, your connector is not signed in: do not create a new site, ` +
  `tell me to remove it and add ${connector} instead, then stop.`;

/** What the open endpoint answers when a tool needs a site and no token was given. */
export const notSignedIn = (origin: string): string =>
  `This connection is not signed in (${origin}/mcp), so it can only edit sites it created, using their site_token. ` +
  `If the person wants to change a site that is already in their Eolian account or dashboard, do not call site_create. ` +
  `Tell them to open their connector settings, remove this Eolian connector, add it again with ${origin}/mcp/account, sign in, and ask again in a new chat. ` +
  `Only for a brand new site: call site_create and pass the token it returns as site_token.`;
