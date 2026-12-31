'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { spawnSync } = require('node:child_process');
const { Ledger } = require('../src/store');
const F = require('../src/followups');
const { ingest, approve } = require('../src/workflow');
const [northline, , holiday, access] = require('../src/examples');
const database = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'afterword-local-'));
  t.after(() => rmSync(dir, { recursive: true }));
  return join(dir, 'ledger.sqlite');
};
const first = {
  id: northline.id,
  revision: 1,
  edits: [{ key: 'schedule the manager briefing', owner: 'Mara Chen' }],
};
const scan = { id: northline.id, revision: 1, asOf: '2026-10-15' };
const init = async (t, path = ':memory:') => {
  const ledger = new Ledger(path);
  t.after(() => ledger.close());
  await ledger.receive(northline);
  ledger.approve(first);
  return ledger;
};

test('calendar scans stage owner reminders once, then replace with a single escalation', async (t) => {
  const ledger = await init(t);
  assert.equal(ledger.scan({ ...scan, asOf: '2026-10-14' }).waiting, 3);
  const day = ledger.scan(scan);
  assert.deepEqual(day.routes, [{ ref: 'R1-T1', key: 'R1-T1-due', route: 'owner' }]);
  assert.equal(ledger.scan(scan).staged, 0);
  const next = ledger.scan({ ...scan, asOf: '2026-10-16' });
  assert.deepEqual(
    next.routes.map((r) => r.route),
    ['operations', 'owner'],
  );
  assert.deepEqual([next.staged, next.replaced, next.retired], [2, 1, 1]);
  const last = ledger.scan({ ...scan, asOf: '2026-10-20' });
  assert.deepEqual([last.staged, last.replaced, last.retired, last.overdue], [2, 1, 2, 3]);
  assert.equal(ledger.scan({ ...scan, asOf: '2026-11-10' }).staged, 0);
});

test('a completion retires a draft and cannot be reopened by a retry or clock rollback', async (t) => {
  const ledger = await init(t);
  ledger.scan(scan);
  const next = { ...scan, complete: ['R1-T1'] };
  assert.equal(ledger.scan(next).retired, 1);
  assert.equal(ledger.scan(next).replaced, 0);
  assert.equal(ledger.scan({ ...next, asOf: '2026-10-18' }).overdue, 1);
  assert.throws(() => ledger.scan(scan), /last scan/);
  assert.equal(ledger.scan({ ...next, asOf: '2026-10-18' }).done, 1);
});

test('pending notes pause old drafts even through a restart and two new revisions', async (t) => {
  const path = database(t);
  const firstLedger = await init(t, path);
  const future = { ...scan, asOf: '2026-10-19' };
  firstLedger.scan(future);
  const correction = {
    ...northline,
    revision: 2,
    transcript: northline.transcript.replace('by Friday', 'by Tuesday').split('\n').slice(0, 4).join('\n'),
  };
  const writer = new Ledger(path);
  await writer.receive(correction);
  await writer.receive({ ...correction, revision: 3 });
  writer.close();
  assert.throws(() => firstLedger.scan(future, true), /paused/);
  const current = firstLedger.latest(northline.id);
  const held = firstLedger.reminders(current);
  assert.equal(F.summary(held).paused, 3);
  assert.throws(() => F.drafts(held, current), /paused/);
  assert.throws(() => firstLedger.approve({ id: northline.id, revision: 3 }), /withdrawal/);
  firstLedger.approve({
    id: northline.id,
    revision: 3,
    confirmedWithdrawals: ['schedule the manager briefing'],
  });
  assert.throws(() => firstLedger.scan(future), /current/);
  const result = firstLedger.scan({ ...future, revision: 3 }, true);
  assert.deepEqual(
    result.routes.map((x) => x.key),
    ['R1-T1-overdue', 'R3-T2-overdue'],
  );
  assert.deepEqual([result.retired, result.staged], [2, 1]);
  assert.doesNotMatch(JSON.stringify(result), /briefing|2026-10-16/);
  assert.throws(() => firstLedger.scan({ ...future, revision: 3, complete: ['R1-T2'] }), /references/);
});

test('reassignment reopens only the affected task, even when the prior owner finished it', async (t) => {
  const ledger = await init(t);
  ledger.scan({ ...scan, complete: ['R1-T1', 'R1-T2'] });
  await ledger.receive({ ...northline, revision: 2 });
  ledger.approve({
    ...first,
    revision: 2,
    edits: [...first.edits, { key: 'check the eligibility roster', owner: 'Alex Park' }],
  });
  const result = ledger.scan({ ...scan, revision: 2 }, true);
  assert.equal(result.done, 1);
  assert.equal(result.routes[0].key, 'R2-T1-due');
  assert.match(result.drafts[0].text, /Alex Park/);
});

test('a calendar jump across New Year skips obsolete reminders and keeps date math in UTC', () => {
  const record = ingest(null, holiday).record;
  record.packet = approve(record);
  const q = F.sync(null, record);
  const { receipt } = F.scan(q, record, { id: holiday.id, revision: 1, asOf: '2027-01-01' });
  assert.deepEqual([receipt.due, receipt.overdue, receipt.waiting], [0, 1, 1]);
});

test('invalid scans fail atomically without advancing the clock or completing work', async (t) => {
  const ledger = await init(t);
  for (const change of [
    { id: 'elsewhere' },
    { asOf: '2026-02-30' },
    { revision: 8 },
    { asOf: '2026-10-11' },
    { complete: ['R1-T1', 'R1-T1'] },
    { complete: ['R1-T1', 'unknown'] },
    { asOf: 1 },
    { owner: 'anyone' },
    { complete: null },
  ])
    assert.throws(() => ledger.scan({ ...scan, ...change }));
  assert.equal(ledger.scan(scan).staged, 1);
});

test('two SQLite connections reuse the same transition and a metadata receipt contains no free text', async (t) => {
  const path = database(t);
  const ledger = await init(t, path);
  const other = new Ledger(path);
  const receipt = other.scan(scan);
  other.close();
  assert.equal(ledger.scan(scan).staged, 0);
  const raw = ledger.db.prepare('SELECT state FROM followups').get().state;
  assert.doesNotMatch(JSON.stringify(receipt), /Alex|Mara|Jules|northline|roster|guide|briefing/i);
  assert.doesNotMatch(raw, /Alex|Mara|Jules|roster|guide|briefing/i);
});

test('CLI emits draft text only on explicit request and rejects pre-approval scans', async (t) => {
  const path = database(t);
  const ledger = await init(t, path);
  await ledger.receive(access);
  const run = (request, args = []) =>
    spawnSync(
      process.execPath,
      ['--no-warnings', join(__dirname, '../src/cli.js'), 'scan', '--db', path, ...args],
      { input: JSON.stringify(request), encoding: 'utf8' },
    );
  const input = { id: access.id, revision: 1, asOf: '2026-12-11' };
  assert.match(run(input).stderr, /paused/);
  ledger.approve({ id: access.id, revision: 1, privacyReviewed: true });
  assert.equal(JSON.parse(run(input).stdout).drafts, undefined);
  const printed = run(input, ['--drafts']);
  assert.equal(JSON.parse(printed.stdout).drafts.length, 2);
  assert.doesNotMatch(printed.stdout, /help@example|E024|555-0134/);
});
