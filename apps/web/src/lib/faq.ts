export interface FaqItem {
  q: string;
  a: string;
  /** Appears on the home page. */
  home?: boolean;
}

export const FAQ: FaqItem[] = [
  {
    q: 'What is Eolian?',
    a: 'A cloud CMS without an admin panel. You connect an AI agent over MCP and manage the site by telling it what to change.',
    home: true,
  },
  {
    q: 'Can I use it today?',
    a: 'Yes. Eolian is in open beta and free. Add https://eolian.app/mcp to your AI agent and ask it to make a site. No account is needed to try it; claim the site within 48 hours to keep it.',
    home: true,
  },
  {
    q: 'Which AI tools work with it?',
    a: 'Anything that supports remote servers over the Model Context Protocol (MCP), for example Claude, Claude Code or Cursor.',
    home: true,
  },
  {
    q: 'Can I undo a change?',
    a: 'Yes. Every publish is saved as a version, and you can make any earlier one live again, from the dashboard with one button. An agent can do it too on a site that publishes without your approval.',
    home: true,
  },
  {
    q: 'Am I locked in?',
    a: 'No. A site is plain files, and you can download the live version from the dashboard as an archive and host it anywhere. Download is free.',
    home: true,
  },
  {
    q: 'Is Site Doctor free?',
    a: 'Yes, and it needs no account. It reads only public DNS, registry and HTTP data.',
    home: true,
  },
  {
    q: 'What does Eolian cost?',
    a: 'It is free during the beta. Paid plans for AI features are planned, but no prices exist yet, so we will not quote any.',
  },
  {
    q: 'Do I need to know how to code?',
    a: 'No. You describe changes in plain language to your AI agent.',
  },
  {
    q: 'What stops an agent from breaking my site?',
    a: 'Agents work in a draft. On a site in your account nothing an agent changes goes live until you have seen it before and after and said yes, unless you switch that off. Publishing is blocked while the checks fail (broken links, leaked keys, missing titles, size limits and more), a failed live check rolls back on its own, and every version can be restored. An agent can still make a bad edit, but you can undo it.',
  },
  {
    q: 'Where is my site hosted?',
    a: 'On Cloudflare, at your own address under eolian.fyi. Custom domains are planned. You can download the files at any time.',
  },
  {
    q: 'Do you train AI models on my content?',
    a: 'No. Eolian does not train models. Your agent’s provider has its own policy, which is worth reading.',
  },
  {
    q: 'Who is behind it?',
    a: 'A small team in the Czech Republic, together with WYSB. See the About page.',
  },
  {
    q: 'What data does Site Doctor keep?',
    a: 'Reports may be cached briefly so repeat checks are fast. It reads public data about a domain and does not collect personal data from the registry.',
  },
];
