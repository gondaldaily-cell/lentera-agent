'use strict';

// killswitch: one action stops everything, immediately, mid-run.
// A STOP file in the repo root (or `lentera stop`) halts the run at the next
// checkpoint — checked before every pipeline stage and before every tool
// call. An in-flight fetch is cancelled via AbortController, not finished.
// A run that passes the timeout is killed the same way.

const fs = require('node:fs');
const config = require('../config');

const HALT_ERROR = 'halted by kill switch';

class KillSwitch {
  constructor({ stopFile, runTimeoutMs } = {}) {
    this.stopFile = stopFile || config.paths.stopFile;
    this.runTimeoutMs = runTimeoutMs || config.runTimeoutMs;
    this.controller = new AbortController();
    this.timer = null;
    this.halted = false;
  }

  get signal() {
    return this.controller.signal;
  }

  stopFileExists() {
    try { return fs.existsSync(this.stopFile); } catch { return false; }
  }

  // Checked before every stage and every tool call.
  check() {
    if (this.halted || this.controller.signal.aborted || this.stopFileExists()) {
      this.halt();
      throw new Error(HALT_ERROR);
    }
  }

  halt() {
    if (!this.halted) {
      this.halted = true;
      this.controller.abort();
    }
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }

  arm() {
    this.disarm();
    this.timer = setTimeout(() => this.halt(), this.runTimeoutMs);
    if (this.timer.unref) this.timer.unref();
  }

  disarm() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }
}

function createStopFile(stopFile) {
  fs.writeFileSync(stopFile || config.paths.stopFile, `STOP requested at ${new Date().toISOString()}\n`, 'utf8');
}

function clearStopFile(stopFile) {
  try { fs.unlinkSync(stopFile || config.paths.stopFile); return true; } catch { return false; }
}

module.exports = { KillSwitch, HALT_ERROR, createStopFile, clearStopFile };
