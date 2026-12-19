import { describe, expect, it } from 'vitest';
import { normalizeDomain, InvalidDomainError } from '../src/domain';

describe('normalizeDomain', () => {
  it.each([
    ['example.com', 'example.com'],
    ['  Example.COM. ', 'example.com'],
    ['https://www.Example.com/path?x=1#y', 'example.com'],
    ['http://example.com:8080', 'example.com'],
    ['bücher.de', 'xn--bcher-kva.de'],
    ['sub.example.co.uk', 'sub.example.co.uk'],
  ])('%s -> %s', (input, out) => expect(normalizeDomain(input)).toBe(out));

  it.each([
    '',
    '   ',
    'localhost',
    'example',
    '127.0.0.1',
    '[::1]',
    '10.0.0.1',
    'foo.local',
    'a.internal',
    '-bad-.com',
    'exa mple.com',
    'foo.123',
    'foo.test',
  ])('rejects %j', (input) => expect(() => normalizeDomain(input)).toThrow(InvalidDomainError));
});
