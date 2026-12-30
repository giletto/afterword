'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {mkdtempSync, rmSync} = require('node:fs');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const {spawnSync} = require('node:child_process');
const {Ledger} = require('../src/store');
const [northline, , fieldnotes] = require('../src/examples');

function database(t) {
  const dir = mkdtempSync(join(tmpdir(), 'afterword-'));
  t.after(() => rmSync(dir, {recursive: true}));
  return join(dir, 'test.sqlite');
}

test('one approved packet survives close, retry and repeated approval', async t => {
  const path = database(t);
  const first = new Ledger(path);
  await first.receive(fieldnotes);
  const review = {id: fieldnotes.id, revision: 1};
  const {packet} = first.approve(review);
  first.close();
  const second = new Ledger(path);
  try {
    const retry = await second.receive(fieldnotes, () => assert.fail('retry ran the model'));
    assert.equal(retry.event, 'duplicate');
    assert.deepEqual(retry.record.packet, packet);
    assert.throws(() => second.approve(review), /already approved/);
    assert.equal(second.summary().tasks, 2);
  } finally { second.close(); }
});

test('discard stale annotation after a newer revision commits on a second connection', async t => {
  const path = database(t);
  const slow = new Ledger(path);
  const fast = new Ledger(path);
  try {
    const result = await slow.receive(fieldnotes, async () => {
      await fast.receive({...fieldnotes, revision: 2});
      return {flags: [5]};
    });
    assert.equal(result.event, 'stale');
    assert.deepEqual(slow.latest(fieldnotes.id).flags, []);
    assert.equal(slow.latest(fieldnotes.id).meeting.revision, 2);
    assert.throws(() => slow.approve({id: fieldnotes.id, revision: 1}), /current revision/);
  } finally { slow.close(); fast.close(); }
});

test('an approval during inference becomes the revision baseline', async () => {
  const ledger = new Ledger(':memory:');
  try {
    await ledger.receive(fieldnotes);
    const next = await ledger.receive({...fieldnotes, revision: 2}, async () => {
      ledger.approve({id: fieldnotes.id, revision: 1});
      return {flags: []};
    });
    assert.equal(next.record.baseline.length, 2);
    assert.equal(ledger.summary().approved, 0);
    assert.equal(ledger.summary().awaitingReview, 1);
  } finally { ledger.close(); }
});

test('model failure does not consume the event and invalid review rolls back', async () => {
  const ledger = new Ledger(':memory:');
  try {
    await assert.rejects(ledger.receive(northline, async () => { throw Error('offline'); }), /offline/);
    assert.equal(ledger.summary().meetings, 0);
    await ledger.receive(northline);
    assert.throws(() => ledger.approve({id: northline.id, revision: 1}), /owner/);
    assert.equal(ledger.summary().approved, 0);
    ledger.approve({id: northline.id, revision: 1, edits: [{key: 'schedule the manager briefing', omit: true}]});
    assert.equal(ledger.summary().tasks, 2);
  } finally { ledger.close(); }
});

test('CLI accepts one JSON value, persists review and returns machine-readable errors', t => {
  const db = database(t);
  const call = (command, input, status = 0) => {
    const proc = spawnSync(process.execPath, ['--no-warnings', join(__dirname, '../src/cli.js'), command, '--db', db],
      {encoding: 'utf8', input: input && JSON.stringify(input)});
    assert.equal(proc.status, status, proc.stderr);
    return JSON.parse(status ? proc.stderr : proc.stdout);
  };
  assert.equal(call('ingest', fieldnotes).event, 'received');
  assert.equal(call('approve', {id: fieldnotes.id, revision: 1}).event, 'approved');
  assert.equal(call('report').approved, 1);
  assert.match(call('ingest', {...fieldnotes, title: 'collision'}, 1).error, /conflict/);
  assert.match(call('ingest', 'x'.repeat(262144), 1).error, /256 KiB/);
});
