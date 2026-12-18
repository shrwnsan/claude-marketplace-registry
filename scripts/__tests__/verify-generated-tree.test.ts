/**
 * Runs scripts/verify-generated-tree.sh the way scan.yml runs it: under
 * `bash -eo pipefail`, from a repository root, against a small throwaway git
 * repository. The script gates the data-update PR in two jobs, so its exit
 * status is the contract under test.
 */

import { execFileSync } from 'child_process';
import type { ExecException } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRIPT = path.join(__dirname, '..', 'verify-generated-tree.sh');
const DATA_DIR = 'public/data';
const SHARDS_DIR = path.join(DATA_DIR, 'plugins');

interface GuardResult {
  status: number;
  output: string;
}

function hasTools(): boolean {
  try {
    execFileSync('bash', ['--version'], { stdio: 'ignore' });
    execFileSync('jq', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// The runner image ships bash and jq; a machine without them cannot run the script.
const describeIfTools = hasTools() ? describe : describe.skip;

const shardIds = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => String(1000 + i));

function writeIndex(dir: string, ids: string[], withBlankId = false): void {
  const records = ids.map((marketplaceId) => ({ id: `${marketplaceId}-a`, marketplaceId }));
  if (withBlankId) records.push({ id: 'orphan', marketplaceId: '' });
  fs.writeFileSync(path.join(dir, DATA_DIR, 'plugins.json'), JSON.stringify(records, null, 2));
}

function writeShards(dir: string, ids: string[]): void {
  for (const id of ids) fs.writeFileSync(path.join(dir, SHARDS_DIR, `${id}.json`), '[]\n');
}

/** A committed tree holding `count` shards, each listed in the index. */
function makeRepo(dir: string, count: number): string[] {
  const ids = shardIds(count);
  fs.mkdirSync(path.join(dir, SHARDS_DIR), { recursive: true });
  writeIndex(dir, ids);
  writeShards(dir, ids);
  fs.writeFileSync(path.join(dir, DATA_DIR, 'index.json'), '{}\n');
  execFileSync('git', ['init', '-q'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync(
    'git',
    ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'base'],
    { cwd: dir, stdio: 'ignore' }
  );
  return ids;
}

/** Deletes `count` shards from the working tree and drops them from the index. */
function deleteShards(dir: string, ids: string[], count: number): string[] {
  const kept = ids.slice(0, ids.length - count);
  for (const id of ids.slice(kept.length)) fs.rmSync(path.join(dir, SHARDS_DIR, `${id}.json`));
  writeIndex(dir, kept);
  return kept;
}

function runGuard(dir: string): GuardResult {
  try {
    const output = execFileSync('bash', ['-eo', 'pipefail', SCRIPT], {
      cwd: dir,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    // `status` is set at runtime for non-zero exits but is missing from the ExecException type.
    const failure = error as ExecException & {
      status?: number | null;
      stdout?: string;
      stderr?: string;
    };
    return {
      status: typeof failure.status === 'number' ? failure.status : -1,
      output: `${failure.stdout ?? ''}${failure.stderr ?? ''}`,
    };
  }
}

describeIfTools('scripts/verify-generated-tree.sh', () => {
  const repos: string[] = [];
  const SLOW = 30000;

  const repo = (count: number): { dir: string; ids: string[] } => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-generated-tree-'));
    repos.push(dir);
    return { dir, ids: makeRepo(dir, count) };
  };

  afterEach(() => {
    for (const dir of repos.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('passes a tree whose shards match the index', () => {
    const { dir } = repo(12);

    expect(runGuard(dir)).toEqual({
      status: 0,
      output: expect.stringContaining('verified: 12 shards match the index'),
    });
  });

  it('ignores index records that have no marketplaceId', () => {
    const { dir, ids } = repo(12);
    writeIndex(dir, ids, true);

    expect(runGuard(dir).status).toBe(0);
  });

  it('fails on a shard the index does not list', () => {
    const { dir } = repo(12);
    writeShards(dir, ['9999']);

    expect(runGuard(dir)).toEqual({
      status: 1,
      output: expect.stringContaining('do not match the marketplaceIds'),
    });
  });

  it('fails on an index entry that has no shard', () => {
    const { dir, ids } = repo(12);
    fs.rmSync(path.join(dir, SHARDS_DIR, `${ids[0]}.json`));

    expect(runGuard(dir)).toEqual({
      status: 1,
      output: expect.stringContaining('do not match the marketplaceIds'),
    });
  });

  it('fails on a file in the shard directory that is not a shard', () => {
    const { dir } = repo(12);
    fs.writeFileSync(path.join(dir, SHARDS_DIR, 'README.md'), '');

    expect(runGuard(dir)).toEqual({
      status: 1,
      output: expect.stringContaining('do not match the marketplaceIds'),
    });
  });

  it('fails when a tracked file outside the shard directory is deleted', () => {
    const { dir } = repo(12);
    fs.rmSync(path.join(dir, DATA_DIR, 'index.json'));

    expect(runGuard(dir)).toEqual({
      status: 1,
      output: expect.stringContaining('deleted outside public/data/plugins/'),
    });
  });

  it('fails when the tree is missing', () => {
    const { dir } = repo(12);
    fs.rmSync(path.join(dir, DATA_DIR), { recursive: true });

    expect(runGuard(dir)).toEqual({
      status: 1,
      output: expect.stringContaining('is missing'),
    });
  });

  it('fails when the index and the shards are both empty', () => {
    const { dir } = repo(12);
    fs.rmSync(path.join(dir, SHARDS_DIR), { recursive: true });
    fs.mkdirSync(path.join(dir, SHARDS_DIR));
    writeIndex(dir, []);

    expect(runGuard(dir)).toEqual({
      status: 1,
      output: expect.stringContaining('12 shards deleted in one run'),
    });
  });

  it(
    'allows deleting shards up to the budget',
    () => {
      const { dir, ids } = repo(500);
      // 2% of 500 is 10, which is also the floor.
      deleteShards(dir, ids, 10);

      expect(runGuard(dir).status).toBe(0);
    },
    SLOW
  );

  it(
    'fails one shard past the budget',
    () => {
      const { dir, ids } = repo(500);
      deleteShards(dir, ids, 11);

      expect(runGuard(dir)).toEqual({
        status: 1,
        output: expect.stringContaining('11 shards deleted in one run; the budget is 10'),
      });
    },
    SLOW
  );

  it(
    'scales the budget with the number of shards on main',
    () => {
      const { dir, ids } = repo(1000);
      const twenty = deleteShards(dir, ids, 20);
      expect(runGuard(dir).status).toBe(0);

      deleteShards(dir, twenty, 1);
      expect(runGuard(dir)).toEqual({
        status: 1,
        output: expect.stringContaining('21 shards deleted in one run; the budget is 20'),
      });
    },
    SLOW
  );
});
