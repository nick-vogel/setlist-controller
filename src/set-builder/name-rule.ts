// The name rule a plan's names are matched by, a song title against a folder's title, a service type against the one
// asked for: two names are one name when they are equal trimmed, with each run of white space as one space, letter case
// ignored. Nothing fuzzier, so "Grace" never names "This Is Amazing Grace". It is not library.ts's short-name rule, which
// matches a part of a folder name for a typed command.

// A name as the rule compares it.
export function nameKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function sameName(a: string, b: string): boolean {
  return nameKey(a) === nameKey(b);
}

// Whether a Planning Center order entry names a song file's section: the section's name is the entry's, or the entry's
// followed by white space and a whole number, both by the name rule, so "Chorus" names "Chorus", "Chorus 1" and
// "chorus  2", and never "Pre Chorus" or "Chorus Tag"; "Chorus 1" never names a bare "Chorus". The set builder's alone:
// ProPresenter, Eos and Charts keep the exact rule in src/shared/match-name.ts.
export function orderNameMatches(entry: string, section: string): boolean {
  const plan = nameKey(entry);
  const name = nameKey(section);
  return name === plan || (name.startsWith(`${plan} `) && /^\d+$/.test(name.slice(plan.length + 1)));
}
