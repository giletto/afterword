'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {ingest, prepare, withFlags, report} = require('../src/workflow');
const [northline, meridian, fieldnotes] = require('../src/examples');
const {flagOverlooked} = require('../src/assistant');
const {summarize} = require('../src/summary');

const intake = (meeting = northline) => ingest(null, meeting).record;
const resolveOwner = {edits: [{key: 'schedule the manager briefing', owner: 'Mara Chen'}]};
const parse = (text, date = northline.date) => intake({...northline, date,
  transcript: text.split('\n').map(line => 'Mara Chen: ' + line).join('\n')});

test('workflow summaries expose evidence and a concrete review step for each example', () => {
  const benefits = summarize(ingest(null, northline));
  assert.match(benefits, /Active 3 · Unresolved 1/);
  assert.match(benefits, /2026-10-15 \| 2, 4/);
  assert.match(benefits, /Assign owner/);
  assert.match(summarize(ingest(null, meridian)), /Resolve conflict/);
  assert.match(summarize(ingest(null, fieldnotes)), /Active 2 · Unresolved 0/);
  assert.match(summarize(ingest(null, fieldnotes)), /unmatched line 5/);
  const vendor = require('../src/examples').find(e => e.id === 'vendor');
  const queue = summarize(ingest(null, vendor));
  assert.match(queue, /unmatched lines 2, 4/);
  assert.doesNotMatch(queue,/warehouse|packing|desk@example/);
});

test('public summaries reject arbitrary records and edited meeting data', () => {
  const event = ingest(null, northline);
  event.record.tasks[0].action = 'untrusted markdown';
  for (const input of [null, event, ingest(null, {...northline, id: 'private'})]) {
    assert.throws(() => summarize(input), /fictional example/);
  }
});

test('correction wins while retaining both line references', () => {
  const {tasks, lines} = intake();
  assert.equal(tasks.length, 3);
  assert.deepEqual(tasks[0].evidence, [2, 4]);
  assert.equal(tasks[0].due, '2026-10-15');
  assert.equal(tasks[0].corrected, true);
  assert.equal(lines[3].kind, 'correction');
  assert.equal(tasks[2].owner, '');
  assert.equal(tasks[2].due, '2026-10-19');
});

test('unowned request blocks drafts until explicitly assigned or omitted', () => {
  const record = intake();
  assert.throws(() => prepare(record), /owner/);
  const draft = prepare(record, resolveOwner);
  assert.match(draft.slack, /Mara Chen · schedule the manager briefing/);
  assert.match(draft.email, /We’ll open the enrollment portal/);
  assert.equal(draft.tasks[2].reviewed, true);
  const partial = prepare(record, {edits: [{key: record.tasks[2].key, omit: true}]});
  assert.equal(partial.tasks.length, 2);
  assert.equal(partial.omitted.length, 1);
  assert.doesNotMatch(partial.email, /manager briefing/);
});

test('conflicting promises clear owner and date, cancellation suppresses a task', () => {
  const record = intake(meridian);
  assert.equal(record.tasks.length, 2);
  assert.equal(record.tasks[0].conflict, true);
  assert.equal(record.tasks[0].owner, '');
  assert.equal(record.tasks[0].due, '');
  assert.deepEqual(record.cancelled[0].evidence, [3, 4]);
  assert.throws(() => prepare(record), /owner/);
  const packet = prepare(record, {edits: [{key: record.tasks[0].key, owner: 'Kai West', due: '2026-11-24'}]});
  assert.doesNotMatch(packet.email, /archive/);
});

test('same exact action can be reassigned and roll over a year', () => {
  const packet = prepare(intake(fieldnotes));
  assert.equal(packet.tasks[1].owner, 'Sam Roy');
  assert.equal(packet.tasks[1].due, '2027-01-02');
  assert.deepEqual(packet.tasks[1].evidence, [3,4]);
});

test('relative calendar days use UTC, with leap day and strict future weekday', () => {
  assert.equal(parse('I will check by tomorrow.', '2028-02-28').tasks[0].due, '2028-02-29');
  assert.equal(parse('I will check by today.').tasks[0].due, northline.date);
  assert.equal(parse('I will check by Monday.').tasks[0].due, '2026-10-19');
  assert.equal(parse('I will check by 2026-10-13.').tasks[0].due, '2026-10-13');
  for (const value of ['yesterday', '2026-02-29', '2026-09-30', 'next Monday', 'Friday morning']) {
    assert.equal(parse('I will check by ' + value + '.').tasks[0].due, '');
  }
});

test('repeated promise merges identical wording without losing citations', () => {
  const {tasks} = parse('I will Check by Friday.\nI’ll check by Friday.');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].conflict, false);
  assert.deepEqual(tasks[0].evidence, [1,2]);
});

test('explicit correction can reopen a cancelled task', () => {
  const {tasks} = parse('Cancel: check.\nCorrection: I will check by Friday.');
  assert.equal(tasks[0].owner, 'Mara Chen');
  assert.equal(tasks[0].corrected, true);
});

test('negatives, uncertain or multi-sentence plans stay as notes', () => {
  for (const line of ['I will not check by Friday.', 'I will check if needed.', 'I will check. Maybe tomorrow.',
    'Sam will check by Friday.', 'Could you send it?', 'I can take care of the handover email.',
    'Mara Chen will check by Friday?', 'I will check by Friday by Monday.']) {
    assert.equal(parse(line).tasks.length, 0, line);
  }
});

test('blank transcript, invalid dates, unknown speakers and ambiguous roster are rejected', () => {
  for (const patch of [
    {transcript: ' '}, {date: '2026-02-29'}, {people: ['Jules Reed', 'Jules Reed']},
    {id: '../x'}, {revision: 0}, {revision: '1'}, {title: 'A\nB'}, {transcript: 'Stranger: text'},
    {transcript: 'Mara Chen: ' + 'x'.repeat(501)}, {transcript: 'Mara Chen: yes\n'.repeat(201)}
  ]) assert.throws(() => intake({...northline, ...patch}));
});

test('CRLF and padded rows preserve meeting identity', () => {
  const record = intake();
  const event = ingest(record, {...northline, transcript: northline.transcript.replaceAll('\n', '  \r\n ')});
  assert.equal(event.event, 'duplicate');
  assert.strictEqual(event.record, record);
});

test('replay is a no-op, stale is distinct, conflicting same revision fails closed', () => {
  const record = intake({...northline, revision: 2});
  assert.equal(ingest(record, northline).event, 'stale');
  assert.equal(ingest(record, record.meeting).event, 'duplicate');
  assert.throws(() => ingest(record, {...record.meeting, title: 'Edited'}), /conflict/);
  assert.throws(() => ingest(record, meridian), /mismatch/);
});

test('review rejects unknown edits, duplicate keys, outside owners and invalid dates', () => {
  const record = intake(fieldnotes);
  const {key} = record.tasks[0];
  for (const edits of [[{key, owner: 'Unknown'}], [{key, due: '2026-02-29'}], [{key, due: '2026-01-01'}],
    [{key, omit: 'false'}], [{key, action: 'rewrite'}], [{key: 'missing'}], [{key},{key}], 'all']) {
    assert.throws(() => prepare(record, {edits}));
  }
  assert.throws(() => prepare(record, {extra: true}), /Invalid review/);
});

test('approval produces an explicit withdrawal after intermediate unapproved revisions', () => {
  const first = intake();
  first.packet = prepare(first, resolveOwner);
  const mid = ingest(first, {...northline, revision: 2}).record;
  const latest = ingest(mid, {...northline, transcript: 'Mara Chen: Just checking in.', revision: 3}).record;
  const packet = prepare(latest);
  assert.equal(packet.removed.length, 3);
  assert.match(packet.slack, /Withdrawn — share the enrollment guide/);
  assert.throws(() => prepare(first), /already approved/);
});

test('empty output is rejected but a decision-only packet is valid', () => {
  assert.throws(() => prepare(parse('No updates.')), /No actions/);
  assert.equal(prepare(parse('Decision: Pause enrollment.')).decisions[0], 'Pause enrollment.');
});

test('report separates unapproved work and counts approved owners only', () => {
  const approved = intake(fieldnotes);
  approved.packet = prepare(approved);
  const summary = report([approved, intake(), intake(meridian)]);
  assert.equal(summary.approved, 1);
  assert.equal(summary.tasks, 2);
  assert.equal(summary.unresolved, 2);
  assert.equal(summary.byOwner['Sam Roy'], 2);
  assert.equal(summary.corrections, 2);
});

test('local model only sees unmatched notes and can require an explicit review', async () => {
  const record = intake(fieldnotes);
  const result = await flagOverlooked(record, 'llama3:8b', async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    assert.equal(init.redirect, 'error');
    const body = JSON.parse(init.body);
    assert.deepEqual(JSON.parse(body.messages[1].content), [{number: 5, text: record.lines[4].text}]);
    assert.deepEqual(body.format.properties.lines.items.enum, [5]);
    return Response.json({done: true, message: {content: '{"lines":[5,5]}'}});
  });
  assert.deepEqual(result.flags, [5]);
  assert.throws(() => prepare(result), /flagged/);
  assert.deepEqual(prepare(result, {acknowledged: true}).tasks, prepare(record).tasks);
});

test('model cannot add facts, cite processed lines or escape the loopback URL', async () => {
  const record = intake(fieldnotes);
  for (const result of [{lines: [0]}, {lines: [6]}, {lines: ['5']}, {lines: [1]},
    {lines: [5], task: 'invented'}, null]) {
    assert.throws(() => withFlags(record, result), /unsupported model/);
  }
  for (const model of ['local:cloud', 'http://invalid', '']) {
    await assert.rejects(flagOverlooked(record, model, () => assert.fail()), /locally installed/);
  }
  await assert.rejects(flagOverlooked(record, 'model', async () => new Response('', {status: 500})), /failed/);
  await assert.rejects(flagOverlooked(record, 'model', async () => Response.json({done: false})), /Incomplete/);
});
