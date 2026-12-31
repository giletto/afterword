'use strict';

const {parseArgs} = require('node:util');
const examples = require('./examples');
const {flagOverlooked} = require('./assistant');

const usage = `Afterword • local meeting drafts

node src/cli.js demo
node src/cli.js example [northline|meridian|fieldnotes|access|northline-launch|vendor]
node src/cli.js ingest --db meetings.sqlite [--screen | --model LOCAL_TAG] < meeting.json
node src/cli.js approve --db meetings.sqlite < review.json
node src/cli.js scan --db meetings.sqlite [--drafts] < scan.json
node src/cli.js report --db meetings.sqlite
node src/cli.js audit MEETING_ID --db meetings.sqlite

Use a dedicated SQLite database and fictional inputs only. See docs/runbook.md.`;

async function readInput() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 256 * 1024) throw Error('Input exceeds 256 KiB.');
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))); }
  catch { throw Error('Expected one UTF-8 JSON document on stdin.'); }
}

async function demo(ledger) {
  const [meeting, conflict] = examples;
  const {record} = await ledger.receive(meeting);
  const review = {id: meeting.id, revision: 1, edits: [{key: record.tasks[2].key, owner: 'Mara Chen'}]};
  const {packet} = ledger.approve(review);
  const retry = await ledger.receive(meeting);
  const update = {...meeting, revision: 2, transcript: meeting.transcript.replace('by Friday', 'by Tuesday')};
  const next = await ledger.receive(update);
  const stale = await ledger.receive(meeting);
  const revised = ledger.approve({...review, revision: 2});
  await ledger.receive(conflict);
  return {
    events: ['received', 'approved', retry.event, next.event, stale.event, revised.event],
    initial: packet.slack, current: revised.packet, report: ledger.summary()
  };
}

async function main() {
  const {values, positionals} = parseArgs({
    options: {db: {type: 'string'}, model: {type: 'string'}, screen: {type:'boolean'}, drafts: {type: 'boolean'}, help: {type: 'boolean'}},
    allowPositionals: true
  });
  const [command, name] = positionals;
  if (values.help || !command) return usage;
  if (positionals.length > (['example','audit'].includes(command) ? 2 : 1)) throw Error(usage);
  if ((values.model !== undefined || values.screen) && command !== 'ingest') throw Error('Use a model with ingest only.');
  if (values.screen && values.model !== undefined) throw Error('Choose either --screen or --model.');
  if (values.drafts && command !== 'scan') throw Error('Use --drafts with scan only.');
  if (command === 'example') {
    const input = examples.find(e => e.id === (name ?? 'northline'));
    if (!input) throw Error(usage);
    return input;
  }
  if (!['ingest','approve','report','demo','audit','scan'].includes(command)) throw Error(usage);
  if (command !== 'demo' && !values.db?.endsWith('.sqlite')) throw Error('Specify --db with a dedicated .sqlite path.');
  const input = ['ingest','approve','scan'].includes(command) ? await readInput() : null;
  const {Ledger} = require('./store');
  const ledger = new Ledger(command === 'demo' ? ':memory:' : values.db);
  try {
    switch (command) {
      case 'ingest': {
        const annotate = values.screen ? require('./screen').annotate :
          values.model !== undefined ? record => flagOverlooked(record, values.model) : undefined;
        return await ledger.receive(input, annotate);
      }
      case 'approve': return ledger.approve(input);
      case 'audit': return ledger.audit(name);
      case 'scan': return ledger.scan(input, Boolean(values.drafts));
      case 'report': return ledger.summary();
      case 'demo': return await demo(ledger);
    }
  } finally { ledger.close(); }
}

process.umask(0o077);
main().then(result => {
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
}).catch(error => {
  const message = error instanceof SyntaxError || error instanceof TypeError || error.code || error.name === 'TimeoutError'
    ? 'Check the arguments, database or local model. Run with --help for usage.' : error.message;
  console.error(JSON.stringify({error: message}));
  process.exitCode = 1;
});
