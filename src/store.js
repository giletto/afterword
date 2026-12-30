'use strict';

const {DatabaseSync} = require('node:sqlite');
const {ingest, prepare, report} = require('./workflow');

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

  async receive(meeting, annotate) {
    const input = ingest(null, meeting).record.meeting;
    const candidate = ingest(this.latest(input.id), input);
    if (['stale', 'duplicate'].includes(candidate.event)) return candidate;
    // Keep slow inference outside the write lock. Reconcile against any newer
    // revision or approval that landed while we waited.
    const flags = annotate ? (await annotate(candidate.record)).flags : [];
    return this.transaction(() => {
      const outcome = ingest(this.latest(input.id), input);
      if (['received', 'revised'].includes(outcome.event)) {
        outcome.record.flags = flags;
        this.db.prepare('INSERT INTO revisions(id, revision, payload) VALUES (?,?,?)')
          .run(input.id, input.revision, JSON.stringify(outcome.record));
      }
      return outcome;
    });
  }

  approve({id, revision, ...choices}) {
    return this.transaction(() => {
      if (typeof id !== 'string' || !Number.isSafeInteger(revision)) throw Error('Specify meeting ID and revision.');
      const record = this.latest(id);
      if (!record || record.meeting.revision !== revision) throw Error('Review the current revision before approval.');
      record.packet = prepare(record, choices);
      const result = this.db.prepare('UPDATE revisions SET payload=?, approved=1 WHERE id=? AND revision=? AND approved=0')
        .run(JSON.stringify(record), id, revision);
      if (result.changes !== 1) throw Error('Approval conflict.');
      return {event: 'approved', packet: record.packet};
    });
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
