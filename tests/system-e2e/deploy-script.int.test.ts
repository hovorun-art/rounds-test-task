import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const scripts = resolve(import.meta.dirname, '../../scripts');

/**
 * A PATH whose aws, terraform and docker only append their arguments to calls.log; `aws sts` answers as logged in or
 * not, and terraform fails so a run that gets past the login check stops there.
 */
function stubbedShell(loggedIn: boolean, terraformExit = 1) {
  const bin = mkdtempSync(join(tmpdir(), 'deploy-stubs-'));
  const log = join(bin, 'calls.log');
  const stub = (name: string, exitCode: string) =>
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${log}\n${exitCode}\n`);
  stub('aws', `[ "$1" = sts ] && exit ${loggedIn ? 0 : 1}; exit 0`);
  stub('terraform', `exit ${terraformExit}`);
  stub('docker', 'exit 0');
  for (const name of ['aws', 'terraform', 'docker']) chmodSync(join(bin, name), 0o755);
  return { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, calls: () => (existsSync(log) ? readFileSync(log, 'utf8') : '') };
}

describe.each(['deploy.sh', 'deploy-destroy.sh'])('%s', (script) => {
  it('Deploy without an AWS login stops early', async () => {
    const shell = stubbedShell(false);

    const run = promisify(execFile)(join(scripts, script), [], { env: shell.env });

    await expect(run).rejects.toMatchObject({
      code: 1,
      stdout: '',
      stderr: expect.stringContaining('Log in first: aws login (or aws configure sso)'),
    });
    expect(shell.calls()).toBe('aws sts get-caller-identity\n');
  });

  it('A logged-in shell gets past the login check', async () => {
    const shell = stubbedShell(true);

    await promisify(execFile)(join(scripts, script), [], { env: shell.env }).catch(() => undefined);

    expect(shell.calls()).toContain('terraform -chdir=infra/aws init');
  });
});

describe('deploy-destroy.sh', () => {
  it('Destroy removes the deployment', async () => {
    const shell = stubbedShell(true, 0);

    await promisify(execFile)(join(scripts, 'deploy-destroy.sh'), [], { env: shell.env });

    expect(shell.calls()).toContain('terraform -chdir=infra/aws destroy\n');
  });
});
