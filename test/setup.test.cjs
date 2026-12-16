const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const bin = path.join(root, 'bin', 'council.js');
const key = 'sk-or-setup-test-value';

function homeDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'council-setup-'));
}

function runSetup(args, env) {
  return spawnSync(process.execPath, [bin, 'setup', ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env }
  });
}

test('council setup --help is plain language', () => {
  const help = spawnSync(process.execPath, [bin, 'setup', '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /OpenRouter/);
  assert.match(help.stdout, /--via/);
  assert.match(help.stdout, /--no-test/);
  assert.match(help.stdout, /--yes/);
});

test('--yes --via cli --no-test saves the three-app choice and does not run a model check', () => {
  const home = homeDir();
  fs.writeFileSync(path.join(home, 'settings.json'), '{"keep":"yes"}\n');
  const result = runSetup(['--yes', '--via', 'cli', '--no-test'], { COUNCIL_HOME: home });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /Claude \(claude\), Gemini \(agy\), and Grok \(grok\)/);
  assert.match(result.stdout, /Skipped the model check/);
  assert.doesNotMatch(result.stdout, /Short check/);
  const saved = JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8'));
  assert.equal(saved.via, 'cli');
  assert.equal(saved.keep, 'yes');
});

test('one-key setup saves the key privately and does not print it', () => {
  const home = homeDir();
  const result = runSetup(['--yes', '--via', 'openrouter', '--no-test'], {
    COUNCIL_HOME: home,
    OPENROUTER_API_KEY: key
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout, /sk-or-setup/);
  assert.doesNotMatch(result.stderr, /sk-or-setup/);
  assert.match(result.stdout, /not yet known to match/);
  const saved = JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8'));
  assert.equal(saved.via, 'openrouter');
  assert.equal(JSON.stringify(saved).includes(key), false);
  const keyFile = path.join(home, 'openrouter.key');
  assert.equal(fs.readFileSync(keyFile, 'utf8').trim(), key);
  if (process.platform !== 'win32') assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
});

test('one-key setup without a key saves nothing', () => {
  const home = homeDir();
  const result = runSetup(['--yes', '--via', 'openrouter', '--no-test'], {
    COUNCIL_HOME: home,
    OPENROUTER_API_KEY: ''
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /OPENROUTER_API_KEY/);
  assert.equal(fs.existsSync(path.join(home, 'settings.json')), false);
  assert.equal(fs.existsSync(path.join(home, 'openrouter.key')), false);
});

test('a key with a space is refused and not saved', () => {
  const home = homeDir();
  const result = runSetup(['--yes', '--via', 'openrouter', '--no-test'], {
    COUNCIL_HOME: home,
    OPENROUTER_API_KEY: 'not a key'
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /not saved/);
  assert.equal(fs.existsSync(path.join(home, 'openrouter.key')), false);
});

test('--via must be cli or openrouter', () => {
  const result = runSetup(['--via', 'both', '--no-test'], { COUNCIL_HOME: homeDir() });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /cli or openrouter/);
});

test('the Mac and Linux installer dry run changes nothing', () => {
  const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'council-prefix-'));
  fs.rmSync(prefix, { recursive: true });
  const result = spawnSync('sh', [path.join(root, 'scripts', 'install.sh')], {
    encoding: 'utf8',
    env: { ...process.env, INSTALL_DRY_RUN: '1', PREFIX: prefix, HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'council-home-')) }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Nothing was downloaded or installed/);
  assert.match(result.stdout, /published latest of open-council-cli/);
  assert.match(result.stdout, /npm install -g --prefix/);
  assert.doesNotMatch(result.stdout, /open-council-cli@/);
  assert.match(result.stdout, /council setup/);
  assert.equal(fs.existsSync(prefix), false);
  const sh = fs.readFileSync(path.join(root, 'scripts', 'install.sh'), 'utf8');
  const ps1 = fs.readFileSync(path.join(root, 'scripts', 'install.ps1'), 'utf8');
  for (const script of [sh, ps1]) {
    assert.match(script, /npm view/);
    assert.match(script, /published latest of/);
    assert.doesNotMatch(script, /open-council-cli@0\.\d+\.\d+/);
  }
  assert.match(ps1, /OpenJS\.NodeJS\.LTS/);
  assert.match(ps1, /INSTALL_DRY_RUN/);
  assert.match(ps1, /council setup/);
  assert.match(ps1, /https:\/\/nodejs\.org\/dist\/latest-v22\.x\//);
});
