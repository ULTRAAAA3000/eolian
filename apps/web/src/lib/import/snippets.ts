import type { NeedsBuild } from '@eolian/core';

/** Ready-to-paste text for the three ways to publish from your own tools. */

export function curlCommand(origin: string, token?: string): string {
  const auth = token ? ` -H "Authorization: Bearer ${token}"` : '';
  return `(cd dist && zip -qr ../site.zip .) && curl --fail-with-body -X POST${auth} -H "content-type: application/zip" --data-binary @site.zip ${origin}/api/deploy`;
}

/** Prompt for Claude Code, Cursor or any agent that can run commands. */
export function agentPrompt(origin: string): string {
  return `Build this project as a static website and publish it on Eolian.
1. Run the build (for Next.js set output: "export" first). Find the folder with index.html (usually dist or out).
2. Run this, replacing "dist" with that folder:
   ${curlCommand(origin)}
3. Give me the "url" and the "claimUrl" (or "reviewUrl", if I have to approve first) from the answer, and keep "siteToken". To update the same site, send it as the header "Authorization: Bearer <siteToken>".`;
}

export function chatPrompt(origin: string): string {
  return `Connect to the Eolian MCP server at ${origin}/mcp. Make me a website about [describe your business], publish it and give me the live address and the claim link.`;
}

export function githubWorkflow(origin: string, build?: NeedsBuild): string {
  const command = build?.command ?? 'npm install && npm run build';
  const output = build?.output ?? 'dist';
  return `# On a site you own, each upload waits for your OK in the Eolian dashboard.
# To publish pushes directly, set the site to publish without asking.
name: Publish to Eolian
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: ${command}
      - run: cd ${output} && zip -qr "$RUNNER_TEMP/site.zip" .
      - run: >
          curl --fail-with-body -X POST
          -H "Authorization: Bearer $EOLIAN_TOKEN"
          -H "content-type: application/zip"
          --data-binary @"$RUNNER_TEMP/site.zip"
          ${origin}/api/deploy
        env:
          EOLIAN_TOKEN: \${{ secrets.EOLIAN_TOKEN }}
`;
}
