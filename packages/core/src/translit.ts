/** Cyrillic to Latin, so "Кафе Ромашка" becomes kafe-romashka and not a bare "site". */
const CYRILLIC: Record<string, string> = Object.fromEntries(
  (
    'а a б b в v г g ґ g д d е e ё e є ye ж zh з z и i і i ї yi й y к k л l м m н n о o п p р r ' +
    'с s т t у u ў u ф f х kh ц ts ч ch ш sh щ shch ы y э e ю yu я ya'
  )
    .split(' ')
    .reduce<string[][]>((out, v, i) => {
      if (i % 2 === 0) out.push([v]);
      else out[out.length - 1]!.push(v);
      return out;
    }, []),
);

/** A lowercase, hyphenated, ASCII form of a name; '' when nothing is left. */
export function transliterate(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u0400-\u04ff]/g, (c) => CYRILLIC[c] ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
