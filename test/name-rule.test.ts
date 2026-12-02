import { describe, expect, it } from 'vitest';
import { nameKey, orderNameMatches, sameName } from '../src/set-builder/name-rule.ts';

// The name rule a plan's names are matched by: trimmed, each run of white space one space, letter case ignored, and
// nothing fuzzier.
describe('the name rule', () => {
  it('reads a name trimmed, with each run of white space as one space, in any letter case', () => {
    expect(nameKey('  Goodness   Of God ')).toBe('goodness of god');
    expect(sameName('  Goodness   Of God ', 'goodness of god')).toBe(true);
    expect(sameName('Goodness\tof\nGod', 'GOODNESS OF GOD')).toBe(true);
  });

  it('never matches a part of a name', () => {
    expect(sameName('Grace', 'This Is Amazing Grace')).toBe(false);
    expect(sameName('Service', 'Sunday Service')).toBe(false);
  });
});

// How a Planning Center order entry names a section of the song file, in the set builder only: the same name, or the
// same name with a number after it.
describe('the order name rule', () => {
  it('matches the same name, or the same name with a whole number after it, by the name rule', () => {
    expect(orderNameMatches('Chorus', 'Chorus')).toBe(true);
    expect(orderNameMatches('Chorus', 'Chorus 1')).toBe(true);
    expect(orderNameMatches('Chorus', 'chorus  2')).toBe(true);
    expect(orderNameMatches(' bridge ', 'Bridge 12')).toBe(true);
    expect(orderNameMatches('Chorus 2', 'chorus 2')).toBe(true);
  });

  it('never matches a numbered name to the bare one, another name that holds it, or a number that is not whole', () => {
    expect(orderNameMatches('Chorus 1', 'Chorus')).toBe(false);
    expect(orderNameMatches('Chorus', 'Pre Chorus')).toBe(false);
    expect(orderNameMatches('Chorus', 'Chorus Tag')).toBe(false);
    expect(orderNameMatches('Chorus', 'Chorus 2b')).toBe(false);
    expect(orderNameMatches('Chorus', 'Chorus1')).toBe(false);
  });
});
