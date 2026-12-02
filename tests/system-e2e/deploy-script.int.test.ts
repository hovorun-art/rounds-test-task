import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const scripts = resolve(import.meta.dirname, '../../scripts');
const run = promisify(execFile);

/** What the stubbed AWS answers: whether the shell is logged in, and how the command on the host ends. */
interface Stubs {
  loggedIn: boolean;
  hostCommand?: 'Success' | 'Failed';
}

/**
 * A PATH whose aws, terraform, docker and curl only append their arguments to calls.log and answer as a deployed
 * stack would; without a host command the terraform stub fails, so a run stops right after the login check.
 */
function stubbedShell({ loggedIn, hostCommand }: Stubs) {
  const bin = mkdtempSync(join(tmpdir(), 'deploy-stubs-'));
  const log = join(bin, 'calls.log');
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${log}\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub(
    'aws',
    `case "$1 $2" in
  "sts get-caller-identity") exit ${loggedIn ? 0 : 1} ;;
  "ssm describe-instance-information") echo Online ;;
  "ssm send-command") echo command-1 ;;
  "ssm get-command-invocation") echo ${hostCommand ?? 'Success'} ;;
esac`,
  );
  stub(
    'terraform',
    hostCommand === undefined
      ? 'exit 1'
      : `case "$*" in
  *"output -raw registry") echo 123456789012.dkr.ecr.eu-central-1.amazonaws.com/competitor-pulse ;;
  *"output -raw instance_id") echo i-0123 ;;
  *"output -raw url") echo https://example.cloudfront.net ;;
  *"output -raw region") echo eu-central-1 ;;
  *"output -raw password_parameter") echo /competitor-pulse/postgres-password ;;
esac`,
  );
  stub('docker', 'exit 0');
  stub('curl', 'exit 0');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('LLM_') && name !== 'LISTING_SOURCE_BASE_URL'));
  return { env: { ...env, PATH: `${bin}:${process.env.PATH}` }, calls: () => (existsSync(log) ? readFileSync(log, 'utf8') : '') };
}

/** The .env the deploy sent to the host, read back from the payload of its SSM command. */
function hostEnv(calls: string): string {
  const payload = calls.match(/echo (\S+) \| base64 -d/)?.[1] ?? '';
  const unpacked = mkdtempSync(join(tmpdir(), 'deploy-payload-'));
  execFileSync('tar', ['-xzf', '-', '-C', unpacked], { input: Buffer.from(payload, 'base64') });
  return readFileSync(join(unpacked, '.env'), 'utf8');
}

describe.each(['deploy.sh', 'deploy-destroy.sh'])('%s', (script) => {
  it('Deploy without an AWS login stops early', async () => {
    const shell = stubbedShell({ loggedIn: false });

    const deploy = run(join(scripts, script), [], { env: shell.env });

    await expect(deploy).rejects.toMatchObject({
      code: 1,
      stdout: '',
      stderr: expect.stringContaining('Log in first: aws login (or aws configure sso)'),
    });
    expect(shell.calls()).toBe('aws sts get-caller-identity\n');
  });
});

describe('deploy.sh', () => {
  it('Deploy without an AWS login stops early (a logged-in shell goes on)', async () => {
    const shell = stubbedShell({ loggedIn: true });

    await run(join(scripts, 'deploy.sh'), [], { env: shell.env }).catch(() => undefined);

    expect(shell.calls()).toContain('terraform -chdir=infra/aws init');
  });

  it('Cloud overrides reach the server (only the ones set in the shell)', async () => {
    const shell = stubbedShell({ loggedIn: true, hostCommand: 'Success' });

    await run(join(scripts, 'deploy.sh'), [], { env: { ...shell.env, LLM_MODEL: 'big-model', LLM_API_KEY: '' } });

    expect(hostEnv(shell.calls())).toContain('LLM_MODEL=big-model\n');
    expect(hostEnv(shell.calls())).not.toContain('LLM_API_KEY');
  });

  it('Deploy ends with a healthy HTTPS address (not when the stack fails on the host)', async () => {
    const shell = stubbedShell({ loggedIn: true, hostCommand: 'Failed' });

    const deploy = run(join(scripts, 'deploy.sh'), [], { env: shell.env });

    await expect(deploy).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('The stack did not start on the host: Failed'),
    });
    expect(shell.calls()).not.toContain('curl');
  });
});

describe('deploy-destroy.sh', () => {
  it('Destroy removes the deployment', async () => {
    const shell = stubbedShell({ loggedIn: true, hostCommand: 'Success' });

    await run(join(scripts, 'deploy-destroy.sh'), [], { env: shell.env });

    expect(shell.calls()).toBe(
      'aws sts get-caller-identity\nterraform -chdir=infra/aws init -input=false\nterraform -chdir=infra/aws destroy\n',
    );
  });
});
