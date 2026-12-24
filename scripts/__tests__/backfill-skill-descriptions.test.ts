import { normalizeSkillPath, repoFromUrl } from '../backfill-skill-descriptions';

describe('normalizeSkillPath', () => {
  it('normalizes scanner-authored manifest paths', () => {
    expect(normalizeSkillPath('./skills/pdf')).toBe('skills/pdf');
    expect(normalizeSkillPath('skills/brag/')).toBe('skills/brag');
    expect(normalizeSkillPath('.')).toBe('');
    expect(normalizeSkillPath('./')).toBe('');
    expect(normalizeSkillPath('')).toBe('');
  });

  it('rejects path traversal segments', () => {
    expect(normalizeSkillPath('..')).toBeNull();
    expect(normalizeSkillPath('skills/../../etc/passwd')).toBeNull();
    expect(normalizeSkillPath('..\\windows')).toBeNull();
  });

  it('rejects URL-breaking characters', () => {
    expect(normalizeSkillPath('skills/x?y')).toBeNull();
    expect(normalizeSkillPath('skills/#anchor')).toBeNull();
    expect(normalizeSkillPath('skills/%2e%2e')).toBeNull();
    expect(normalizeSkillPath('skills/a b')).toBeNull();
  });
});

describe('repoFromUrl', () => {
  it('parses owner/repo from GitHub URLs', () => {
    expect(repoFromUrl('https://github.com/anthropics/skills')).toBe('anthropics/skills');
    expect(repoFromUrl('https://github.com/a/b.git')).toBe('a/b');
    expect(repoFromUrl('git@github.com:a/b')).toBe('a/b');
  });

  it('returns null for malformed or unsafe values', () => {
    expect(repoFromUrl('https://gitlab.com/a/b')).toBeNull();
    expect(repoFromUrl('')).toBeNull();
    expect(repoFromUrl(undefined)).toBeNull();
    // Trailing garbage is discarded by the capture; the extracted value is
    // restricted to the safe alphabet, so this is safe, not a rejection.
    expect(repoFromUrl('https://github.com/a/b?q=1<nject')).toBe('a/b');
  });
});
