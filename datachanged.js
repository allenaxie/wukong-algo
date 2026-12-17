#!/usr/bin/env node
/*
 * Did data.json change in substance since the last commit?  Used by sync.ps1 to decide whether to publish.
 * Exit 1 = changed (publish), 0 = same (discard the rebuild).
 *
 * Ignored, because they move with the clock and not with the data:
 *   - generated                                   (build timestamp)
 *   - daysLive, monthsLive, profitPerMonth        in the LIVE stats only (portfolio + each live strategy):
 *     the live record runs first fill -> now, and the page re-derives them at view time (liveClock).
 * The backtest lineup's profitPerMonth is NOT ignored: it only changes when a backtest is re-pointed.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const CLOCK = ['daysLive', 'monthsLive', 'profitPerMonth'];

function strip(d) {
  delete d.generated;
  const live = [d.portfolio && d.portfolio.stats].concat((d.strategies || []).map(s => s.stats));
  for (const st of live) if (st) for (const k of CLOCK) delete st[k];
  return JSON.stringify(d);
}

const cur = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
let prev;
try {
  prev = JSON.parse(execFileSync('git', ['show', 'HEAD:data.json'], { cwd: __dirname, encoding: 'utf8', maxBuffer: 64 << 20 }));
} catch (e) {
  console.log('datachanged: no committed data.json to compare with; treating as changed');
  process.exit(1);
}

const changed = strip(cur) !== strip(prev);
console.log(changed ? 'datachanged: data.json changed in substance' : 'datachanged: only clock fields moved');
process.exit(changed ? 1 : 0);
