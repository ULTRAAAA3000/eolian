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
    a: 'Only Site Doctor, our free domain diagnostics. The CMS itself is still being built. Join the waitlist and you get one email when it opens.',
    home: true,
  },
  {
    q: 'Which AI tools work with it?',
    a: 'Anything that supports the Model Context Protocol (MCP), for example Claude or Cursor. Site Doctor already has an MCP endpoint you can add today.',
    home: true,
  },
  {
    q: 'Can I undo a change?',
    a: 'That is the design. Every edit is a commit, so you can go back to any earlier version.',
    home: true,
  },
  {
    q: 'Am I locked in?',
    a: 'No. The site is designed to export as a normal git repository that you can host anywhere. Export is free.',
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
    a: 'No. You describe changes in plain language to your AI agent. Knowing git helps if you want to read the history, but it is optional.',
  },
  {
    q: 'What stops an agent from breaking my site?',
    a: 'Edits are meant to be checked against the Site Spec before publishing, every edit is a commit, and rollback is one request. An agent can still make a bad edit, but it can always be undone.',
  },
  {
    q: 'Where is my site hosted?',
    a: 'The plan is Cloudflare’s network, with custom domains. Because export is a plain git repository, you are not tied to that.',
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
