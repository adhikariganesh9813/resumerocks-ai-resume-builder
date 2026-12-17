const { execSync } = require('child_process');

// Which commit this process is running. Read once at startup, because that is
// exactly the point: a running Node process keeps the code it loaded, so a
// server started before a `git pull` still serves the old behaviour. Comparing
// this against the latest commit tells you whether a deploy actually took.
// Tried in order: an explicit env var, the `git` command, then the .git folder
// read directly. Hostinger's redeploys can run without the git binary on PATH,
// which left this as "unknown"; reading .git/HEAD needs no binary.
function commitFromGitFiles(root) {
  const fs = require('fs');
  const path = require('path');
  const gitDir = path.join(root, '.git');
  const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
  if (!head.startsWith('ref: ')) return head.slice(0, 7); // detached HEAD
  const ref = head.slice(5);
  const loose = path.join(gitDir, ref);
  if (fs.existsSync(loose)) return fs.readFileSync(loose, 'utf8').trim().slice(0, 7);
  const packed = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8');
  const line = packed.split('\n').find((l) => l.endsWith(` ${ref}`));
  if (line) return line.slice(0, 7);
  throw new Error('ref not found');
}

const COMMIT = (() => {
  const root = `${__dirname}/../..`;
  if (process.env.COMMIT_SHA) return String(process.env.COMMIT_SHA).slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch (err) {
    // fall through
  }
  try {
    return commitFromGitFiles(root);
  } catch (err) {
    // Not a git checkout — not worth failing a health check over.
    return 'unknown';
  }
})();

const STARTED_AT = new Date().toISOString();

function getStatus() {
  return {
    status: 'ok',
    message: 'pong',
    commit: COMMIT,
    node: process.version,
    startedAt: STARTED_AT,
    timestamp: new Date().toISOString(),
  };
}

module.exports = { getStatus };
