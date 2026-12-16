'use strict';

const path = require('path');
const {spawn} = require('child_process');

class ReaderError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}

const EXIT_CODES = {2: 'sqlite_unavailable', 3: 'verification_failed'};

// One child process per call; stdout is bounded and the child is killed on timeout.
function spawnChild(childPath, args, timeoutMs, maxOutput) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', childPath, ...args], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    });
    const chunks = [];
    let size = 0;
    let stderr = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => {
      finish(new ReaderError('timeout'));
      child.kill();
    }, timeoutMs);
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > maxOutput) {
        finish(new ReaderError('output_too_large'));
        child.kill();
      } else chunks.push(chunk);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2048); });
    child.once('error', error => finish(new ReaderError('spawn_failed', error.message)));
    child.once('close', code => {
      if (code === 0) finish(null, Buffer.concat(chunks).toString('utf8'));
      else finish(new ReaderError(EXIT_CODES[code] || 'reader_failed', stderr.trim().slice(-300)));
    });
  });
}

// Bounded pool for single-card reads. Index loads (snapshot build) run separately so a
// burst of detail requests can never starve a version switch.
function createReader({maxConcurrent = 3, maxQueued = 30, detailTimeoutMs = 4000, indexTimeoutMs = 60000,
  childPath = path.join(__dirname, '..', 'reader-child.js')} = {}) {
  let active = 0;
  const waiting = [];
  const start = job => {
    active++;
    spawnChild(childPath, job.args, detailTimeoutMs, 1024 * 1024).then(job.resolve, job.reject).finally(() => {
      active--;
      while (waiting.length) {
        const next = waiting.shift();
        if (Date.now() - next.queuedAt > detailTimeoutMs) next.reject(new ReaderError('busy'));
        else { start(next); break; }
      }
    });
  };
  return {
    readCard(filename, id) {
      return new Promise((resolve, reject) => {
        const job = {args: ['card', filename, String(id)], resolve, reject, queuedAt: Date.now()};
        if (active < maxConcurrent) start(job);
        else if (waiting.length >= maxQueued) reject(new ReaderError('busy'));
        else waiting.push(job);
      }).then(text => JSON.parse(text));
    },
    async loadIndex(spec) {
      return JSON.parse(await spawnChild(childPath, ['index', JSON.stringify(spec)], indexTimeoutMs, 512 * 1024 * 1024));
    },
    stats: () => ({active, waiting: waiting.length})
  };
}

module.exports = {ReaderError, createReader};
