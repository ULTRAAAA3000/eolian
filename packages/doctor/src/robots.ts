/** Just enough of RFC 9309 to answer "may this crawler read the home page?". */

interface Group {
  agents: string[];
  rules: { allow: boolean; path: string }[];
}

function parse(text: string): Group[] {
  const groups: Group[] = [];
  let open = false;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(raw);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === 'user-agent') {
      if (!open) groups.push({ agents: [], rules: [] });
      open = true;
      groups[groups.length - 1]!.agents.push(value.toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      open = false;
      // An empty Disallow means "nothing is disallowed".
      if (value && groups.length)
        groups[groups.length - 1]!.rules.push({ allow: key === 'allow', path: value });
    }
  }
  return groups;
}

/** Whether "/" is allowed. The longest matching rule wins, and Allow wins a tie. */
export function allowsHome(robotsTxt: string, agent: string): boolean {
  const groups = parse(robotsTxt);
  const name = agent.toLowerCase();
  const own = groups.filter((g) => g.agents.includes(name));
  const used = own.length ? own : groups.filter((g) => g.agents.includes('*'));
  const matching = used
    .flatMap((g) => g.rules)
    .filter((r) => ['/', '/*', '*', '/$'].includes(r.path));
  if (!matching.length) return true;
  const longest = Math.max(...matching.map((r) => r.path.length));
  return matching.some((r) => r.path.length === longest && r.allow);
}
