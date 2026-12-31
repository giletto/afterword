'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Ledger } = require('../src/store');
const examples = require('../src/examples');
const { ingest, withFlags, preview, prepare, approve } = require('../src/workflow');
const { annotate, inspect, assess } = require('../src/screen');
const { evaluate } = require('../examples/evaluate');
const vendor = examples.find((e) => e.id === 'vendor');

test('second pass flags only uncovered, unprotected line numbers', () => {
  const { record } = ingest(null, vendor);
  const baseline = structuredClone(record);
  assert.deepEqual(annotate(record), { flags: [2, 4] });
  assert.deepEqual(
    inspect(record).map((f) => f.cues[0]),
    ['can you', 'i can'],
  );
  assert.deepEqual(record, baseline);
  assert.deepEqual(
    annotate(
      ingest(
        null,
        examples.find((e) => e.id === 'fieldnotes'),
      ).record,
    ),
    { flags: [5] },
  );
  assert.deepEqual(assess('Can you check this for staff ID A197?'), { flag: false, cues: [] });
  assert.deepEqual(assess('Can you send it to user@example.test?'), { flag: false, cues: [] });
  assert.deepEqual(assess('Please ask [phone removed] to confirm.'), { flag: false, cues: [] });
  assert.deepEqual(assess('🗒'), { flag: false, cues: [] });
});

test('a preview cannot acknowledge flags, change recipients or grant approval', () => {
  const record = withFlags(ingest(null, vendor).record, { lines: [2, 4] });
  const draft = preview(record);
  assert.equal(draft.tasks.length, 1);
  assert.doesNotMatch(draft.email + draft.slack, /warehouse|packing|desk@example|contact sheet/);
  assert.equal(record.packet, null);
  assert.throws(() => prepare(record), /flagged lines/);
  assert.throws(() => approve(record, { privacyReviewed: true }), /flagged lines/);
  assert.throws(() => approve(record, { acknowledged: true }), /masked lines/);
  assert.throws(() => approve(record, { privacyReviewed: true, acknowledged: 1 }), /flagged lines/);
  const packet = approve(record, { privacyReviewed: true, acknowledged: true });
  assert.deepEqual(packet.tasks, draft.tasks);
  assert.throws(() => inspect({ ...record, packet }), /pending/);
});

test('new evidence requires a new approval and old flags cannot survive a new revision', async (t) => {
  const ledger = new Ledger(':memory:');
  t.after(() => ledger.close());
  await ledger.receive(vendor, annotate);
  const review = { id: vendor.id, revision: 1, privacyReviewed: true, acknowledged: true };
  ledger.approve(review);
  const next = {
    ...vendor,
    revision: 2,
    transcript: vendor.transcript.replace(
      'I can take care of the warehouse briefing.',
      'I will arrange the warehouse briefing by Friday.',
    ),
  };
  const { record } = await ledger.receive(next, annotate);
  assert.equal(record.packet, null);
  assert.deepEqual(record.flags, [2]);
  assert.equal(record.tasks.length, 2);
  assert.deepEqual(record.tasks[1].evidence, [4]);
  assert.throws(() => ledger.approve(review), /current revision/);
  assert.throws(() => ledger.approve({ ...review, revision: 2, acknowledged: false }), /flagged lines/);
  ledger.approve({ ...review, revision: 2 });
  const audit = ledger.audit(vendor.id);
  assert.deepEqual(
    audit.map((r) => r.flaggedLines),
    [[2, 4], [2]],
  );
  assert.doesNotMatch(JSON.stringify(audit), /warehouse|can you|packing|desk@example|Jules/);
});

test('CLI opt-in persists flags on retry and rejects ambiguous model selections', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'afterword-model-'));
  t.after(() => rmSync(dir, { recursive: true }));
  function run(...options) {
    return spawnSync(
      process.execPath,
      [join(__dirname, '../src/cli.js'), 'ingest', '--db', join(dir, 'review.sqlite'), ...options],
      { input: JSON.stringify(vendor), encoding: 'utf8' },
    );
  }
  const both = run('--model', 'local', '--screen');
  assert.equal(both.status, 1);
  assert.match(both.stderr, /Choose either/);
  assert.deepEqual(JSON.parse(run('--screen').stdout).record.flags, [2, 4]);
  const retry = JSON.parse(run().stdout);
  assert.equal(retry.event, 'duplicate');
  assert.deepEqual(retry.record.flags, [2, 4]);
});

test('reproduce the published development results, including false alarms and misses', () => {
  const { errors, ...counts } = evaluate();
  assert.deepEqual(counts, {
    training: 80,
    threshold: 0.63,
    evaluated: 32,
    truePositive: 13,
    trueNegative: 14,
    falsePositive: 2,
    falseNegative: 3,
  });
  assert.equal(errors.length, 5);
});

test('the threshold experiment uses the live model without changing its decisions', () => {
  const screen = require('../src/screen');
  const {compare} = require('../examples/evaluate');
  const baseline = annotate(ingest(null, vendor).record);
  const defaults = compare();
  assert.equal(defaults.rows.length, 32);
  assert.equal(new Set(defaults.rows.map(r=>r.text)).size, 32);
  for (const row of defaults.rows) {
    assert.equal(row.flag, screen.assess(row.text).flag);
    assert.equal(row.flag, row.score >= screen.threshold);
  }
  let last = 32;
  for (let i=0; i<=100; i++) {
    const counts = compare(i / 100);
    assert.equal(counts.truePositive + counts.falseNegative,16);
    assert.equal(counts.trueNegative + counts.falsePositive,16);
    const load = counts.truePositive + counts.falsePositive;
    assert.ok(load <= last);
    last = load;
  }
  assert.equal(last, 0);
  assert.equal(compare(0.4).truePositive, 14);
  assert.equal(compare(0.4).falsePositive, 3);
  assert.deepEqual(annotate(ingest(null, vendor).record),baseline);
  assert.equal(screen.threshold,0.63);
});

test('invalid cutoffs and protected text cannot enter the model experiment', () => {
  const {classify} = require('../src/screen');
  const {compare} = require('../examples/evaluate');
  for (const cutoff of [null,NaN,Infinity,-0.01,1.1,'0.5']) assert.throws(()=>compare(cutoff),/threshold/);
  for (const text of ['Please contact a@example.test', 'I can email [email removed]', 'staff ID A197']) {
    assert.equal(classify(text),null);
  }
});
