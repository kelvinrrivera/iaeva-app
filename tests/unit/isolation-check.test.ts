/**
 * Regression tests for scripts/check-isolation.sh (T02).
 *
 * The isolation check is a safety gate: it is meant to stop push/deploy/migrate when the
 * working copy is pointed at Domicita (the upstream project IAEVA was forked from)
 * instead of at IAEVA itself.
 *
 * The inherited script did the opposite. It was copied from Domicita, where the string
 * "iaeva" identified the *foreign* project, and the condition was never flipped after the
 * fork. The result:
 *
 *   - `git@github.com:kelvinrrivera/iaeva-app.git` (the CORRECT remote) was reported as
 *     "❌ Git remote contains 'iaeva' — STOP".
 *   - `.env.local` keys holding the correct `iaeva.com` domain were reported as
 *     "contains references to Domicita".
 *   - A genuine Domicita remote would NOT have been flagged at all.
 *
 * A safety gate that fails on the correct configuration and passes on the wrong one is
 * worse than no gate: it trains the operator to ignore it, and it does not block the case
 * it exists to block.
 *
 * These tests run the real script against throwaway fixture directories, so they assert
 * observable behaviour (exit code + message) rather than re-implementing its logic.
 *
 * No secret is ever read or printed: fixtures contain only synthetic values.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

const SCRIPT_SRC = resolve(__dirname, '../../scripts/check-isolation.sh');

type RunResult = { code: number; output: string };

/**
 * Runs check-isolation.sh inside a synthetic repo fixture.
 *
 * The script resolves its target from its own location (`$BASH_SOURCE/..`), so the fixture
 * gets a `scripts/` dir holding a copy of the script under test.
 */
function runInFixture(opts: { remote: string; envLocal?: string }): RunResult {
  const dir = mkdtempSync(join(tmpdir(), 'iaeva-isolation-'));
  try {
    mkdirSync(join(dir, 'scripts'));
    copyFileSync(SCRIPT_SRC, join(dir, 'scripts', 'check-isolation.sh'));

    // Minimal git repo with a controlled remote; `git init` needs no network.
    const git = (args: string[]) =>
      execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
    git(['init', '--quiet']);
    git(['remote', 'add', 'origin', opts.remote]);

    if (opts.envLocal !== undefined) {
      writeFileSync(join(dir, '.env.local'), opts.envLocal);
    }

    try {
      const output = execFileSync('bash', ['scripts/check-isolation.sh'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
      });
      return { code: 0, output };
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      return { code: e.status ?? -1, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Synthetic fixtures only — no real credentials.
const IAEVA_REMOTE = 'git@github.com:kelvinrrivera/iaeva-app.git';
const DOMICITA_REMOTE = 'git@github.com:kelvinrrivera/domicita-app.git';

const IAEVA_ENV = [
  'NEXT_PUBLIC_APP_URL=https://app.iaeva.com',
  'NEXT_PUBLIC_LANDING_URL=https://iaeva.com',
  'RESEND_FROM_EMAIL=hola@iaeva.com',
].join('\n');

const DOMICITA_ENV = [
  'NEXT_PUBLIC_APP_URL=https://app.domicita.com',
  'NEXT_PUBLIC_LANDING_URL=https://domicita.com',
].join('\n');

describe('check-isolation.sh', () => {
  describe('correct IAEVA configuration', () => {
    let result: RunResult;
    beforeAll(() => {
      result = runInFixture({ remote: IAEVA_REMOTE, envLocal: IAEVA_ENV });
    });

    it('passes on the real IAEVA remote', () => {
      expect(
        result.code,
        `the IAEVA remote must pass the gate, got:\n${result.output}`,
      ).toBe(0);
    });

    it('does not call the IAEVA domain "Domicita contamination"', () => {
      expect(result.output).not.toMatch(/references to Domicita/i);
    });
  });

  describe('Domicita configuration (the case the gate exists to block)', () => {
    it('fails on a Domicita remote', () => {
      const result = runInFixture({ remote: DOMICITA_REMOTE, envLocal: IAEVA_ENV });
      expect(
        result.code,
        `a Domicita remote must STOP the gate, got:\n${result.output}`,
      ).toBe(1);
      expect(result.output).toMatch(/domicita/i);
    });

    it('fails when .env.local points at Domicita', () => {
      const result = runInFixture({ remote: IAEVA_REMOTE, envLocal: DOMICITA_ENV });
      expect(
        result.code,
        `a Domicita .env.local must STOP the gate, got:\n${result.output}`,
      ).toBe(1);
    });
  });

  it('propagates a real non-zero exit code when it reports failure', () => {
    // A gate that prints "FAILED" but exits 0 is silently ignored by CI.
    const result = runInFixture({ remote: DOMICITA_REMOTE });
    expect(result.output).toMatch(/isolation check failed/i);
    expect(result.code).not.toBe(0);
  });

  it('ignores Domicita mentions inside comments', () => {
    // The real .env.local carries a warning comment ("NEVER paste Domicita production
    // credentials here"). Matching comment text made the gate fail on a correctly
    // configured file, which is how a safety gate gets ignored.
    const result = runInFixture({
      remote: IAEVA_REMOTE,
      envLocal: [
        '# NEVER paste Domicita production credentials here.',
        '   # another domicita warning, indented',
        IAEVA_ENV,
      ].join('\n'),
    });
    expect(
      result.code,
      `comment-only mentions must not trip the gate, got:\n${result.output}`,
    ).toBe(0);
  });

  it('still fails when a real assignment points at Domicita despite comments', () => {
    const result = runInFixture({
      remote: IAEVA_REMOTE,
      envLocal: [
        '# NEVER paste Domicita production credentials here.',
        'NEXT_PUBLIC_LANDING_URL=https://domicita.com',
      ].join('\n'),
    });
    expect(result.code).toBe(1);
    expect(result.output).toMatch(/NEXT_PUBLIC_LANDING_URL/);
  });

  it('never prints a secret-looking value from .env.local', () => {
    const canary = 'sk_test_SECRETCANARY_must_not_be_printed';
    const result = runInFixture({
      remote: IAEVA_REMOTE,
      envLocal: `${IAEVA_ENV}\nSTRIPE_SECRET_KEY=${canary}`,
    });
    expect(result.output).not.toContain(canary);
  });
});
