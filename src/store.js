'use strict';

const {DatabaseSync} = require('node:sqlite');
const {createHash} = require('node:crypto');
const {receipt} = require('./privacy');
const Followups = require('./followups');
const {ingest, approve, report, withFlags} = require('./workflow');

class Ledger {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout=4000;
      CREATE TABLE IF NOT EXISTS revisions (
        id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        payload TEXT NOT NULL,
        approved INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(id,revision)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS followups (
        id TEXT PRIMARY KEY, state TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS fingerprints (
        id TEXT NOT NULL, revision INTEGER NOT NULL, fingerprint TEXT NOT NULL,
        PRIMARY KEY(id,revision)
      ) STRICT;
    `);
  }

  close() { this.db.close(); }

  latest(id) {
    const row = this.db.prepare('SELECT payload FROM revisions WHERE id=? ORDER BY revision DESC LIMIT 1').get(id);
    return row && JSON.parse(row.payload);
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  reminders(record) {
    const row = this.db.prepare('SELECT state FROM followups WHERE id=?').get(record.meeting.id);
    return Followups.sync(row && JSON.parse(row.state), record);
  }

  saveReminders(queue) {
    this.db.prepare('INSERT INTO followups(id,state) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state')
      .run(queue.id, JSON.stringify(queue));
  }

  scan(input, includeDrafts = false) {
    return this.transaction(() => {
      const record = typeof input?.id === 'string' && this.latest(input.id);
      if (!record) throw Error('Check the meeting ID.');
      const {queue, receipt} = Followups.scan(this.reminders(record), record, input);
      this.saveReminders(queue);
      return includeDrafts ? {...receipt, drafts: Followups.drafts(queue, record)} : receipt;
    });
  }

  async receive(meeting, annotate) {
    const input = ingest(null, meeting).record.meeting;
    // Detect collisions even when two different source contacts become the same mask.
    const fingerprint=createHash('sha256').update(meeting.transcript.trim().split(/\r?\n/)
      .map(line=>line.trim()).filter(Boolean).join('\n')).digest('hex');
    const current=()=>{
      const result=ingest(this.latest(input.id),input);
      if(result.event==='duplicate'){
        const prior=this.db.prepare('SELECT fingerprint FROM fingerprints WHERE id=? AND revision=?')
          .get(input.id,input.revision);
        if(prior && prior.fingerprint!==fingerprint) throw Error('Revision conflict. Increase the revision.');
      }
      return result;
    };
    const candidate = current();
    if (['stale', 'duplicate'].includes(candidate.event)) return candidate;
    // Keep slow inference outside the write lock. Reconcile against any newer
    // revision or approval that landed while we waited.
    const flags = annotate
      ? withFlags(candidate.record, {lines: (await annotate(candidate.record)).flags}).flags : [];
    return this.transaction(() => {
      const outcome = current();
      if (['received', 'revised'].includes(outcome.event)) {
        outcome.record.flags = flags;
        this.db.prepare('INSERT INTO fingerprints(id,revision,fingerprint) VALUES (?,?,?)')
          .run(input.id,input.revision,fingerprint);
        this.db.prepare('INSERT INTO revisions(id, revision, payload) VALUES (?,?,?)')
          .run(input.id, input.revision, JSON.stringify(outcome.record));
        this.saveReminders(this.reminders(outcome.record));
      }
      return outcome;
    });
  }

  approve({id, revision, ...choices}) {
    return this.transaction(() => {
      if (typeof id !== 'string' || !Number.isSafeInteger(revision)) throw Error('Specify meeting ID and revision.');
      const record = this.latest(id);
      if (!record || record.meeting.revision !== revision) throw Error('Review the current revision before approval.');
      record.packet = approve(record, choices);
      const result = this.db.prepare('UPDATE revisions SET payload=?, approved=1 WHERE id=? AND revision=? AND approved=0')
        .run(JSON.stringify(record), id, revision);
      if (result.changes !== 1) throw Error('Approval conflict.');
      this.saveReminders(this.reminders(record));
      return {event: 'approved', packet: record.packet};
    });
  }

  audit(id) {
    if(typeof id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))throw Error('Specify a meeting ID.');
    return this.db.prepare('SELECT payload FROM revisions WHERE id=? ORDER BY revision')
      .all(id).map(row=>receipt(JSON.parse(row.payload)));
  }

  summary() {
    const rows = this.db.prepare(`
      SELECT payload FROM revisions
      JOIN (SELECT id, MAX(revision) AS revision FROM revisions GROUP BY id)
        USING(id, revision)
    `).all();
    return report(rows.map(row => JSON.parse(row.payload)));
  }
}

module.exports = {Ledger};
