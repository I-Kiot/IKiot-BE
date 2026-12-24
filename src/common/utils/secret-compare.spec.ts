import { secretEquals } from './secret-compare';

describe('secretEquals', () => {
  it('matches equal secrets', () => {
    expect(secretEquals('abc123', 'abc123')).toBe(true);
  });

  it('rejects different secrets, including different lengths', () => {
    expect(secretEquals('abc123', 'abc124')).toBe(false);
    expect(secretEquals('abc', 'abc123')).toBe(false);
  });

  it('never matches an empty value', () => {
    expect(secretEquals('', '')).toBe(false);
    expect(secretEquals('', 'abc')).toBe(false);
    expect(secretEquals('abc', '')).toBe(false);
  });
});
