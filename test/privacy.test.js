'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {mkdtempSync, readFileSync, rmSync} = require('node:fs');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const {approve, ingest, prepare, withFlags} = require('../src/workflow');
const {mask, protectedLines, receipt} = require('../src/privacy');
const {Ledger} = require('../src/store');
const {flagOverlooked} = require('../src/assistant');
const [, , support, access] = require('../src/examples');

const personal = /help@example\.test|555-0134|E024/;
const sensitive = /Kei|Jo Vale|access|support portal|training guide|northline|@/i;
const make = input => ingest(null, input).record;
const database = t => {
  const directory = mkdtempSync(join(tmpdir(), 'afterword-privacy-'));
  t.after(() => rmSync(directory, {recursive: true}));
  return join(directory, 'ledger.sqlite');
};

test('detected details are masked before extraction, persistence, annotation and drafting', async t => {
  const db = database(t);
  const ledger = new Ledger(db);
  try {
    const input = {...access, transcript: access.transcript + '\nJo Vale: Decision: Use help@example.test.'};
    const {record} = await ledger.receive(input, async candidate => {
      assert.doesNotMatch(JSON.stringify(candidate), personal);
      return candidate;
    });
    assert.deepEqual(protectedLines(record), [3, 4, 6]);
    assert.match(record.meeting.transcript, /\[phone removed\]/);
    assert.match(record.meeting.transcript, /\[staff ID removed\]/);
    assert.equal(mask(record.meeting.transcript), record.meeting.transcript);
    assert.equal(mask('Use 2026-12-10 and 2026-12-11.'), 'Use 2026-12-10 and 2026-12-11.');
    const choice = {id: access.id, revision: 1, reviewer: 'jordan'};
    assert.throws(() => ledger.approve(choice), /masked lines/);
    assert.throws(() => ledger.approve({...choice, privacyReviewed: 'true'}), /masked lines/);
    assert.equal(ledger.summary().approved, 0);
    const {packet} = ledger.approve({...choice, privacyReviewed: true});
    assert.doesNotMatch(JSON.stringify(packet), personal);
    assert.match(packet.slack, /\[email removed\]/);
    assert.equal(ledger.audit(access.id)[0].privacyReviewed, true);
  } finally { ledger.close(); }
  assert.doesNotMatch(readFileSync(db, 'utf8'), personal);
});

test('a changed source that produces the same masked value is a collision', async () => {
  const ledger = new Ledger(':memory:');
  try {
    await ledger.receive(access);
    assert.equal((await ledger.receive({...access, transcript: access.transcript.replaceAll('\n','\r\n')})).event, 'duplicate');
    await assert.rejects(ledger.receive({...access, transcript: access.transcript.replace('help@', 'duty@')}), /conflict/);
    assert.equal(ledger.audit(access.id).length, 1);
    assert.throws(() => make({...access, title: 'Contact help@example.test'}), /contact information/);
  } finally { ledger.close(); }
});

test('protected rows are ineligible even as model flags', async () => {
  const record = make(access);
  assert.equal(await flagOverlooked(record, 'local', () => assert.fail('unexpected request')), record);
  assert.throws(() => withFlags(record, {lines: [3]}), /unsupported model/);
  const more = make({...access, transcript: access.transcript + '\nJo Vale: I might help tomorrow.'});
  const checked = await flagOverlooked(more, 'local', async (_, options) => {
    assert.doesNotMatch(options.body, personal);
    assert.deepEqual(JSON.parse(JSON.parse(options.body).messages[1].content), [{number: 6, text: 'I might help tomorrow.'}]);
    return {ok: true, json: async () => ({done: true, message: {content: '{"lines":[6]}'}})};
  });
  assert.deepEqual(checked.flags, [6]);
  assert.throws(() => approve(checked, {privacyReviewed: true}), /flagged lines/);
  assert.throws(() => approve(checked, {acknowledged: true}), /masked lines/);
  assert.equal(approve(checked, {acknowledged: true, privacyReviewed: true}).approval.privacyReviewed, true);
});

function revision(transcript) {
  const first = make(support);
  first.packet = approve(first);
  const pending = ingest(first, {...support, revision: 2, transcript: 'Rae Song: Decision: Review next week.'});
  return ingest(pending.record, {...support, revision: 3, transcript}).record;
}

test('the review compares against the last approval and records before and after values', () => {
  const record = revision('Ana Gates: I will write the escalation guide by Monday.');
  const draft = prepare(record);
  assert.equal(draft.changes.length, 1);
  assert.equal(draft.changes[0].before.owner, 'Sam Roy');
  assert.equal(draft.changes[0].before.due, '2026-12-31');
  assert.deepEqual(draft.changes[0].after, {owner: 'Ana Gates', due: '2027-01-04'});
  assert.deepEqual(draft.withdrawals.map(w => w.reason), ['absent']);
  assert.throws(() => approve(record), /Confirm each/);
  const confirmedWithdrawals = [draft.withdrawals[0].key];
  const packet = approve(record, {reviewer: 'mina', confirmedWithdrawals});
  assert.equal(packet.approval.confirmedWithdrawals, 1);
  assert.equal(receipt({...record, packet}).modified, 1);
});

test('cancelled and manually omitted tasks both need explicit, exact confirmation', () => {
  const record = revision('Sam Roy: Cancel: write the escalation guide.\nRae Song: I will update the on-call rota by Friday.');
  const edits = [{key: 'update the on-call rota', omit: true}];
  const draft = prepare(record, {edits});
  assert.deepEqual(draft.withdrawals.map(w => w.reason), ['cancelled', 'omitted']);
  const keys = draft.withdrawals.map(w => w.key);
  for (const bad of [true, [], [keys[0]], [keys[0], keys[0]], [keys[1], 'wrong'], [...keys, 'extra']]) {
    assert.throws(() => approve(record, {edits, confirmedWithdrawals: bad}), /Confirm each/);
  }
  assert.equal(approve(record, {edits, confirmedWithdrawals: keys.reverse()}).tasks.length, 0);
  assert.throws(() => approve(record, {edits, confirmedWithdrawals: keys, reviewer: 'admin'}), /listed reviewer/);
});

test('rollback preserves the unapproved revision until withdrawals are confirmed', async () => {
  const ledger = new Ledger(':memory:');
  try {
    await ledger.receive(support);
    ledger.approve({id: support.id, revision: 1});
    await ledger.receive({...support, revision: 2, transcript: 'Rae Song: Decision: Review next week.'});
    const choices = {id: support.id, revision: 2};
    assert.throws(() => ledger.approve(choices), /Confirm each/);
    assert.equal(ledger.audit(support.id)[1].state, 'pending');
    const confirmedWithdrawals = ledger.latest(support.id).baseline.map(t => t.key);
    ledger.approve({...choices, confirmedWithdrawals});
    const audit = ledger.audit(support.id);
    assert.deepEqual(audit.map(r => [r.revision, r.active, r.withdrawn]), [[1, 2, 0], [2, 0, 2]]);
    assert.equal(ledger.summary().tasks, 0);
  } finally { ledger.close(); }
});

test('the CLI audit excludes meeting IDs, speakers, notes, task text and all draft content', t => {
  const db = database(t);
  const invoke = (args, input) => {
    const result = spawnSync(process.execPath, ['--no-warnings', join(__dirname, '../src/cli.js'), ...args, '--db', db],
      {encoding: 'utf8', input: input && JSON.stringify(input)});
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  invoke(['ingest'], access);
  invoke(['approve'], {id: access.id, revision: 1, reviewer: 'mina', privacyReviewed: true});
  const raw = invoke(['audit', access.id]);
  assert.doesNotMatch(raw, sensitive);
  const [entry] = JSON.parse(raw);
  assert.deepEqual(entry.protectedLines, [3, 4]);
  assert.equal(entry.reviewer, 'mina');
  assert.equal(new Date(entry.approvedAt).toISOString(), entry.approvedAt);
});

test('an invalid annotation callback cannot enter the audit or persist a record', async () => {
  const ledger = new Ledger(':memory:');
  try {
    for (const flags of [['untrusted text'], [3], [999]]) {
      await assert.rejects(ledger.receive(access, async () => ({flags})), /unsupported model/);
    }
    assert.deepEqual(ledger.audit(access.id), []);
  } finally { ledger.close(); }
});
