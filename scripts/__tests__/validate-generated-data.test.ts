/**
 * Size-gate tests for the generated data validator (design-003 §5).
 *
 * Covers the per-file override map (plugins.json at 20 MiB, everything else
 * at the 10 MiB default) and the 80%-of-gate early-warning ERROR, including
 * that its message carries the written decision + expiry deadline.
 *
 * All files are synthetic, built in a temp dir — the real multi-MB data
 * files are never touched.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { GeneratedDataValidator } from '../validate-generated-data';

const TWENTY_MB = 20 * 1024 * 1024;
const TEN_MB = 10 * 1024 * 1024;

const validator = new GeneratedDataValidator();

/** Build a JSON file of at least `minBytes` bytes. */
const writeSizedJson = (
  dir: string,
  fileName: string,
  minBytes: number,
  payload: unknown = {}
): string => {
  const filePath = path.join(dir, fileName);
  // Pad with a long filler string so the serialized JSON reaches minBytes.
  const filler = 'x'.repeat(Math.max(0, minBytes) + 1024);
  const content = Array.isArray(payload)
    ? JSON.stringify([...payload, filler])
    : JSON.stringify({ ...(payload as Record<string, unknown>), filler });
  expect(Buffer.byteLength(content)).toBeGreaterThanOrEqual(minBytes);
  fs.writeFileSync(filePath, content);
  return filePath;
};

const writePluginsJson = (dir: string, minBytes: number): string => {
  const filePath = path.join(dir, 'plugins.json');
  const content = JSON.stringify([
    {
      id: 'test-plugin',
      name: 'test-plugin',
      isValid: true,
      // Filler to reach the target size without adding array elements the
      // sample validation would reject.
      description: 'x'.repeat(minBytes),
    },
  ]);
  expect(Buffer.byteLength(content)).toBeGreaterThanOrEqual(minBytes);
  fs.writeFileSync(filePath, content);
  return filePath;
};

const validate = async (filePath: string) =>
  // validateFile is private; tests reach it through the instance.
  (
    validator as unknown as {
      validateFile(f: string): Promise<{ isValid: boolean; errors: string[] }>;
    }
  ).validateFile(filePath);

describe('generated data size gates (design-003 §5)', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'size-gate-'));
    // Point the validator's directories at the temp dir; only the file path
    // passed to validateFile matters for these tests.
    Object.assign(validator, { dataDir: dir, generatedDir: dir, publicDataDir: dir });
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('plugins.json under 80% of its 20 MiB gate passes', async () => {
    const filePath = writePluginsJson(dir, Math.floor(TWENTY_MB * 0.75)); // ~75%
    const result = await validate(filePath);
    expect(result.isValid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  test('plugins.json above 80% of its gate fails with the decision + expiry message', async () => {
    const filePath = writePluginsJson(dir, Math.floor(TWENTY_MB * 0.85)); // ~85%
    const result = await validate(filePath);
    expect(result.isValid).toBe(false);
    const message = result.errors.find((e) => e.includes('% of its size gate'));
    expect(message).toBeDefined();
    expect(message).toContain('plugins.json'); // names the file/decision
    expect(message).toContain('split or re-gate');
    expect(message).toMatch(/before \d{4}-\d{2}-\d{2}/); // carries the deadline
    expect(message).toContain('10,000 marketplaces');
    expect(message).toContain('not re-gated');
  });

  test('override applies only to plugins.json — another file of the same size fails its 10 MiB gate', async () => {
    // Same ~15 MiB body that passes under plugins.json's 20 MiB gate.
    const filePath = writeSizedJson(dir, 'stats.json', Math.floor(TWENTY_MB * 0.75));
    const result = await validate(filePath);
    expect(result.isValid).toBe(false);
    expect(result.errors.some((e) => e.includes('exceeds maximum'))).toBe(true);
    expect(result.errors.some((e) => e.includes('10 MB'))).toBe(true);
  });

  test('default 10 MiB gate unchanged for other generated files', async () => {
    // ~85% of the default gate: early-warning error fires against 10 MiB.
    const filePath = writeSizedJson(dir, 'marketplaces.json', Math.floor(TEN_MB * 0.85));
    const result = await validate(filePath);
    expect(result.isValid).toBe(false);
    const message = result.errors.find((e) => e.includes('% of its size gate'));
    expect(message).toBeDefined();
    expect(message).toContain('10 MB');
  });

  test('small files still pass with no gate errors', async () => {
    // A file name with no type-specific validator exercises the size checks alone.
    const filePath = writeSizedJson(dir, 'misc.json', 1024);
    const result = await validate(filePath);
    expect(result.isValid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });
});
