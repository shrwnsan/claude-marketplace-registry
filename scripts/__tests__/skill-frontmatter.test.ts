import { parseSkillFrontmatter, extractSkillDescription } from '../lib/skill-frontmatter';

describe('parseSkillFrontmatter', () => {
  it('parses a flat scalar front matter block', () => {
    const content = [
      '---',
      'name: my-skill',
      'description: Does a useful thing',
      'version: 1.2.0',
      '---',
      '',
      '# My Skill',
      '',
      'Usage text.',
    ].join('\n');
    const parsed = parseSkillFrontmatter(content);
    expect(parsed.ok).toBe(true);
    expect(parsed.fields['name']).toBe('my-skill');
    expect(parsed.fields['description']).toBe('Does a useful thing');
    expect(parsed.firstBodyParagraph).toBe('Usage text.');
  });

  it('handles a BOM before the opening delimiter', () => {
    const content = '\ufeff---\nname: x\ndescription: y\n---\nbody';
    expect(parseSkillFrontmatter(content).ok).toBe(true);
  });

  it('strips matching quotes', () => {
    const parsed = parseSkillFrontmatter(
      '---\nname: \'quoted\'\ndescription: "double quoted"\n---\n'
    );
    expect(parsed.fields['name']).toBe('quoted');
    expect(parsed.fields['description']).toBe('double quoted');
  });

  it('strips inline comments on unquoted values', () => {
    const parsed = parseSkillFrontmatter('---\ndescription: real text # comment\n---\n');
    expect(parsed.fields['description']).toBe('real text');
  });

  it('fails closed on block scalar indicators', () => {
    const content = '---\ndescription: |\n  line one\n---\n';
    expect(parseSkillFrontmatter(content).ok).toBe(false);
    expect(parseSkillFrontmatter('---\ndescription: >\n  folded\n---\n').ok).toBe(false);
  });

  it('fails closed when a block scalar body contains a column-0 delimiter', () => {
    // The desync attack: nested content the scanner must not try to interpret.
    const content = '---\ndescription: |\n  text\n---\nmore\n---\n';
    expect(parseSkillFrontmatter(content).ok).toBe(false);
  });

  it('fails closed on indented continuation lines', () => {
    const content = '---\ndescription: first\n  continued\n---\n';
    expect(parseSkillFrontmatter(content).ok).toBe(false);
  });

  it('fails closed on duplicate keys', () => {
    const content = '---\ndescription: one\ndescription: two\n---\n';
    expect(parseSkillFrontmatter(content).ok).toBe(false);
  });

  it('fails closed on unterminated front matter', () => {
    expect(parseSkillFrontmatter('---\nname: x\n').ok).toBe(false);
  });

  it('fails closed on a value line with no key', () => {
    expect(parseSkillFrontmatter('---\njust text\n---\n').ok).toBe(false);
  });

  it('fails closed when there is no front matter at all', () => {
    expect(parseSkillFrontmatter('# Just a heading\n').ok).toBe(false);
    expect(parseSkillFrontmatter('').ok).toBe(false);
  });

  it('fails closed on a `...` document terminator instead of `---`', () => {
    expect(parseSkillFrontmatter('---\nname: x\n...\n').ok).toBe(false);
  });

  it('accepts keys with digits, hyphens and underscores', () => {
    const parsed = parseSkillFrontmatter('---\nmy-key_2: value\n---\n');
    expect(parsed.fields['my-key_2']).toBe('value');
  });
});

describe('extractSkillDescription', () => {
  it('returns the description field when present', () => {
    const content = '---\nname: x\ndescription: The good text\n---\nBody paragraph.\n';
    expect(extractSkillDescription(content)).toBe('The good text');
  });

  it('falls back to the first body paragraph when description is absent', () => {
    const content = '---\nname: x\n---\n\n## Head\n\nBody paragraph here.\n';
    expect(extractSkillDescription(content)).toBe('Body paragraph here.');
  });

  it('returns null on parse failure — never publishes YAML junk', () => {
    // The exact shape the old extractor published as ~16k descriptions.
    const junkShape =
      '---\nname: acquiring-disk-image\nversion: 0.5.0\ndisable-model-invocation: true\n---\n';
    // Parses flat (so ok=true) but has no description field and no body:
    // the old extractor would have published "name: acquiring-disk-image".
    expect(extractSkillDescription(junkShape)).toBeNull();
    // Block scalar with colon-0 body: old parser could be desynced by this.
    expect(extractSkillDescription('---\ndescription: |\n  name: fake\n---\n')).toBeNull();
  });

  it('returns null when the block parses but yields no text', () => {
    expect(extractSkillDescription('---\nname: x\ndescription: ""\n---\n')).toBeNull();
  });
});
