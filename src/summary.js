'use strict';

const {readFileSync} = require('node:fs');
const {isDeepStrictEqual} = require('node:util');
const examples = require('./examples');
const {ingest, report} = require('./workflow');
const {annotate} = require('./screen');

// Only known, freshly ingested examples may reach the public workflow summary.
function summarize(event) {
  const fixture = examples.find(item => item.id === event?.record?.meeting?.id);
  if (!fixture || !isDeepStrictEqual(event, ingest(null, fixture))) {
    throw Error('Expected a fresh fictional example from the intake CLI.');
  }
  const {record} = event;
  const {flags} = annotate(record);
  const {unresolved, corrections} = report([record]);
  const lines = [
    '## Review queue · ' + record.meeting.title,
    '',
    'Active ' + record.tasks.length + ' · Unresolved ' + unresolved + ' · Corrections ' + corrections +
      ' · Cancelled ' + record.cancelled.length,
    '',
    '| Action | Owner | Due date | Source lines |',
    '| --- | --- | --- | --- |'
  ];
  for (const task of record.tasks) {
    const owner = task.conflict ? '**Resolve conflict**' : task.owner || '**Assign owner**';
    lines.push('| ' + [task.action, owner, task.due || '**Check date**', task.evidence.join(', ')].join(' | ') + ' |');
  }
  lines.push('', flags.length
    ? 'Local check · Review unmatched ' + (flags.length === 1 ? 'line ' : 'lines ') + flags.join(', ') + ' before approval.'
    : 'Local check · No additional lines flagged. Read the full transcript.');
  lines.push('', 'Fictional input. Awaiting human review. No messages sent.');
  return lines.join('\n');
}

if (require.main === module) {
  try { console.log(summarize(JSON.parse(readFileSync(0, 'utf8')))); }
  catch {
    console.error('Could not summarize a fresh fictional meeting.');
    process.exitCode = 1;
  }
}

module.exports = {summarize};
