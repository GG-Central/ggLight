// ---------------------------------------------------------------------------
// gitUpdater.js
//
// Checks this app's own git checkout against its remote so the dashboard can
// warn staff when a newer version is available, and pull it on request.
// Shells out to the `git` CLI (must be installed, and this directory must
// be a git repo with a configured upstream) rather than using a git
// library - nothing here needs more than fetch/rev-list/pull.
// ---------------------------------------------------------------------------

const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const REPO_DIR = __dirname;
const AUTO_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes - git state changes rarely

let cachedState = {
  branch: null,
  localCommit: null,
  localMessage: null,
  remoteCommit: null,
  remoteMessage: null,
  hasUpstream: false,
  behind: 0,
  ahead: 0,
  updateAvailable: false,
  checkedAt: null,
  error: null,
};

async function git(args) {
  const { stdout } = await execFileAsync('git', args, { cwd: REPO_DIR });
  return stdout.trim();
}

// Re-fetch from the remote and recompute ahead/behind counts. Updates and
// returns the cached state that GET /api/update/status serves (that route
// itself never triggers a network call - only this does).
async function checkNow() {
  try {
    await git(['fetch']);

    const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
    const localCommit = await git(['rev-parse', '--short', 'HEAD']);
    const localMessage = await git(['log', '-1', '--format=%s']);

    let remoteCommit = null;
    let remoteMessage = null;
    let hasUpstream = false;
    let behind = 0;
    let ahead = 0;

    try {
      remoteCommit = await git(['rev-parse', '--short', '@{u}']);
      remoteMessage = await git(['log', '-1', '--format=%s', '@{u}']);
      const counts = await git(['rev-list', '--left-right', '--count', 'HEAD...@{u}']);
      const [aheadStr, behindStr] = counts.split(/\s+/);
      ahead = Number(aheadStr) || 0;
      behind = Number(behindStr) || 0;
      hasUpstream = true;
    } catch {
      // No upstream configured for this branch - can't tell if it's behind.
      // Not a hard error, just leaves updateAvailable false.
    }

    cachedState = {
      branch,
      localCommit,
      localMessage,
      remoteCommit,
      remoteMessage,
      hasUpstream,
      behind,
      ahead,
      updateAvailable: behind > 0,
      checkedAt: new Date().toISOString(),
      error: null,
    };
  } catch (err) {
    cachedState = { ...cachedState, error: err.message, checkedAt: new Date().toISOString() };
  }

  return cachedState;
}

function getStatus() {
  return cachedState;
}

// Fast-forward only - refuses to merge/rebase. This runs unattended on a
// production cafe PC, so it should fail loudly rather than create a merge
// commit or leave the working tree in a confusing state.
//
// Also refuses if there are uncommitted local changes (e.g. config.js
// hand-edited via an onboard menu discovery, per how this project has
// actually been tuned in practice) - pulling on top of those risks losing
// or conflicting with edits nobody committed yet.
async function pull() {
  const dirty = await git(['status', '--porcelain']);
  if (dirty) {
    throw new Error(
      'Local changes present (e.g. a hand-edited config.js) - commit or stash them before pulling.'
    );
  }

  const output = await git(['pull', '--ff-only']);
  await checkNow();
  return { output, state: cachedState };
}

function startAutoCheck() {
  checkNow().catch(err => console.error('[update] initial check failed:', err.message));
  setInterval(() => {
    checkNow().catch(err => console.error('[update] periodic check failed:', err.message));
  }, AUTO_CHECK_INTERVAL_MS);
}

module.exports = { checkNow, getStatus, pull, startAutoCheck };
