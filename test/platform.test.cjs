const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const bin = path.join(__dirname, '..', 'bin', 'council.js');
const posixMessage = /needs a POSIX shell/;
const nativeCommands = [[], ['--help'], ['--version'], ['vet', '--help'], ['polish', '--help'], ['doctor', '--help'], ['setup'], ['approve', '--help'], ['not-a-command']];
const posixCommands = [['init'], ['run'], ['review'], ['build'], ['office'], ['deliberate'], ['backlog'], ['approve']];

function assertPosixOnly(result, args) {
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, posixMessage, args.join(' '));
  assert.match(result.stderr, /council vet/);
}

// Copy only the launcher; the CLI sentinel proves import without loading real commands or models.
function launcherFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-platform-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.mkdirSync(path.join(dir, 'dist'));
  const entry = path.join(dir, 'bin', 'council.js');
  fs.copyFileSync(bin, entry);
  fs.writeFileSync(path.join(dir, 'dist', 'cli.js'), 'process.stdout.write("CLI imported\\n");\n');
  return entry;
}

function runAs(platform, entry, args = []) {
  const script = `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });
    require(${JSON.stringify(entry)});`;
  return spawnSync(process.execPath, ['-e', script, '--', ...args], { encoding: 'utf8' });
}

test('native Windows runs idea commands and refuses the code council', { skip: process.platform !== 'win32' }, () => {
  for (const args of posixCommands) {
    assertPosixOnly(spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' }), args);
  }
  for (const args of nativeCommands) {
    const result = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' });
    assert.ifError(result.error);
    assert.doesNotMatch(result.stderr, posixMessage, args.join(' ') || '(no args)');
  }
  const help = spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /vet/);
});

test('win32 imports the CLI for vet, polish, doctor, and setup, and stops before a code-council command', (t) => {
  const entry = launcherFixture(t);
  for (const args of posixCommands) {
    assertPosixOnly(runAs('win32', entry, args), args);
  }
  for (const args of nativeCommands) {
    const result = runAs('win32', entry, args);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'CLI imported\n');
    assert.equal(result.stderr, '');
  }
});

for (const platform of ['darwin', 'linux', 'freebsd']) {
  test(`${platform} reaches the CLI import`, (t) => {
    const result = runAs(platform, launcherFixture(t));
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'CLI imported\n');
    assert.equal(result.stderr, '');
  });
}
