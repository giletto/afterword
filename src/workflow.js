'use strict';

// Pure functions shared by the static workspace and the SQLite-backed CLI.
const workflow = (() => {
  const { mask, protectedLine, protectedLines } = typeof module !== 'undefined' ? require('./privacy') : privacy;
  const reviewers = Object.freeze({ desk:'Operations desk', jordan:'Jordan Cole', mina:'Mina Shah' });
  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const clean = (text, max) => typeof text === 'string' && text.trim() === text &&
    text.length > 0 && text.length <= max && !/[\u0000-\u001f\u007f]/u.test(text);
  const validDate = value => {
    if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
  };
  function dueDate(start, when = '') {
    if (validDate(when)) return when >= start ? when : '';
    const day = when.toLowerCase();
    const weekday = weekdays.indexOf(day);
    const date = new Date(start);
    let offset;
    if (day === 'today') offset = 0;
    else if (day === 'tomorrow') offset = 1;
    else if (weekday >= 0) offset = (weekday - date.getUTCDay() + 7) % 7 || 7;
    else return '';
    date.setUTCDate(date.getUTCDate() + offset);
    const result = date.toISOString().slice(0, 10);
    return validDate(result) ? result : '';
  }

  function normalize(input) {
    const {id, title, date, people, revision, transcript} = input || {};
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ||
        !Number.isSafeInteger(revision) || revision < 1 || !clean(title, 120) || !validDate(date)) {
      throw Error('Check meeting ID, title, date and positive revision.');
    }
    if (!Array.isArray(people) || !people.length || people.length > 40 ||
        people.some(p => !clean(p, 60) || !/^[\p{L}][\p{L}\p{M} .’\x27-]*$/u.test(p) || /^(i|someone)$/i.test(p)) ||
        new Set(people.map(p => p.toLowerCase())).size !== people.length) {
      throw Error('Use 1–40 distinct participant names.');
    }
    if (typeof transcript !== 'string' || !transcript.trim() || transcript.length > 30000) {
      throw Error('Use 1–30,000 characters of meeting notes.');
    }
    const rows = transcript.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (rows.length > 200) throw Error('Use up to 200 speaker lines.');
    rows.forEach((row, index) => {
      if (!people.includes(row.split(':')[0]) || !row.includes(':') || !clean(row.slice(row.indexOf(':') + 1).trim(), 500)) {
        throw Error('Line ' + (index + 1) + ' needs a listed speaker, a colon and 1–500 characters.');
      }
    });
    if (protectedLine(title)) throw Error('Remove contact information from the meeting title.');
    return {id, title, date, revision, people, transcript: rows.map(mask).join('\n')};
  }

  function interpret(text, speaker, people) {
    const correction = /^correction:\s*/i.test(text);
    const body = text.replace(/^correction:\s*/i, '').replace(/[.?!]$/, '').trim();
    const cancel = body.match(/^cancel:\s*(.+)$/i);
    if (cancel) return {action: cancel[1], cancelled: true};
    const self = body.match(/^i(?: will|['’]ll) (.+)$/i);
    const request = body.match(/^can someone (.+)$/i);
    const assigned = body.match(/^(.{1,60}?) will (.+)$/i);
    const owner = self ? speaker : request ? '' : assigned?.[1];
    if (!request && (!people.includes(owner) || text.endsWith('?'))) return;
    const statement = self?.[1] ?? request?.[1] ?? assigned?.[2];
    if (!statement || /^(?:not|never)\b|[?!.]\s|\b(?:if|unless|maybe)\b/i.test(statement)) return;
    const [action, when, extra] = statement.split(/\s+by\s+/i);
    if (!clean(action, 200) || extra !== undefined) return;
    return {action, when, owner, correction};
  }

  function extract(meeting) {
    const grouped = new Map();
    const lines = meeting.transcript.split('\n').map((row, index) => {
      const number = index + 1;
      const speaker = row.split(':')[0];
      const text = row.slice(speaker.length + 1).trim();
      const line = {number, speaker, text, kind: 'note'};
      if (/^decision:\s*\S/i.test(text)) return {...line, kind: 'decision'};
      const change = interpret(text, speaker, meeting.people);
      if (!change) return line;
      const key = change.action.toLowerCase().replace(/\s+/g, ' ');
      const prior = grouped.get(key);
      const evidence = [...(prior?.evidence || []), number];
      if (change.cancelled) {
        grouped.set(key, {key, action: change.action, evidence, cancelled: true});
        return {...line, kind: 'cancellation'};
      }
      let {action, owner, correction} = change;
      let due = dueDate(meeting.date, change.when);
      const conflict = Boolean(prior && !correction &&
        (prior.cancelled || prior.conflict || prior.owner !== owner || prior.due !== due));
      if (conflict) { owner = ''; due = ''; }
      grouped.set(key, {key, action, owner, due, evidence, conflict, corrected: correction || Boolean(prior?.corrected)});
      return {...line, kind: correction ? 'correction' : 'commitment'};
    });
    const all = [...grouped.values()];
    return {lines, tasks: all.filter(t => !t.cancelled), cancelled: all.filter(t => t.cancelled)};
  }

  function ingest(previous, input) {
    const meeting = normalize(input);
    if (previous) {
      if (meeting.id !== previous.meeting.id) throw Error('Meeting ID mismatch.');
      if (meeting.revision < previous.meeting.revision) return {event: 'stale', record: previous};
      if (meeting.revision === previous.meeting.revision) {
        if (JSON.stringify(meeting) !== JSON.stringify(previous.meeting)) throw Error('Revision conflict. Increase the revision.');
        return {event: 'duplicate', record: previous};
      }
    }
    const approved = previous?.packet?.tasks || previous?.baseline || [];
    // Carry one generation of evidence, without copying nested revisions.
    const baseline = approved.map(({key, action, owner, due})=>({key,action,owner,due}));
    const record = {meeting, ...extract(meeting), baseline, flags: [], packet: null};
    return {event: previous ? 'revised' : 'received', record};
  }

  // The model may escalate an overlooked note. It never supplies task text, dates or recipients.
  function withFlags(record, result) {
    const list = result?.lines;
    if (record.packet || !Array.isArray(list) || Object.keys(result).length !== 1 ||
        !list.every(n => Number.isInteger(n) && record.lines[n - 1]?.kind === 'note' && !protectedLine(record.lines[n - 1].text))) {
      throw Error('Rejected unsupported model evidence.');
    }
    return {...record, flags: [...new Set(list)].sort((a, b) => a - b)};
  }

  function prepare(record, choices = {}) {
    if (record.flags.length && choices?.acknowledged !== true) throw Error('Review flagged lines before approval.');
    return preview(record, choices);
  }

  // Let a reviewer inspect the exact draft before acknowledging any omissions.
  function preview(record, choices = {}) {
    const {meeting, baseline, flags} = record;
    if (record.packet) throw Error('This revision was already approved.');
    if (!choices || typeof choices !== 'object' || Array.isArray(choices) ||
        Object.keys(choices).some(k => !['edits','acknowledged'].includes(k))) throw Error('Invalid review.');
    const edits = choices.edits ?? [];
    if (!Array.isArray(edits) || edits.some(e => !e || !record.tasks.some(t => t.key === e.key) ||
        Object.keys(e).some(k => !['key', 'owner', 'due', 'omit'].includes(k)) ||
        (Object.hasOwn(e, 'omit') && typeof e.omit !== 'boolean')) ||
        new Set(edits.map(e => e.key)).size !== edits.length) throw Error('Invalid or duplicate task edit.');
    const tasks = [];
    const omitted = [];
    for (const original of record.tasks) {
      const edit = edits.find(e => e.key === original.key) || {};
      if (edit.omit) { omitted.push(original.key); continue; }
      const {owner, due} = {...original, ...edit};
      if (!meeting.people.includes(owner) || !validDate(due) || due < meeting.date) {
        throw Error('Choose an owner and a valid due date for each included action.');
      }
      const before = baseline.find(t => t.key === original.key);
      const change = !before ? 'added' : before.owner !== owner || before.due !== due ? 'updated' : 'unchanged';
      tasks.push({...original, owner, due, change, reviewed: original.due !== due || original.owner !== owner});
    }
    const withdrawals = baseline.filter(t => !tasks.some(next => next.key === t.key)).map(t => ({
      key:t.key, action:t.action, owner:t.owner, due:t.due,
      reason:record.cancelled.some(c=>c.key===t.key) ? 'cancelled' : omitted.includes(t.key) ? 'omitted' : 'absent'
    }));
    const removed = withdrawals.map(t=>t.action);
    const changes=tasks.filter(t=>t.change==='updated').map(t=>({
      key:t.key, action:t.action, before:baseline.find(old=>old.key===t.key), after:{owner:t.owner,due:t.due}
    }));
    const decisions = record.lines.filter(l => l.kind === 'decision').map(l => l.text.replace(/^decision:\s*/i, ''));
    if (!tasks.length && !decisions.length && !removed.length) throw Error('No actions, decisions or withdrawals to draft.');
    const updates = [
      ...decisions.map(text => 'Decision — ' + text),
      ...tasks.map(t => t.owner + ' · ' + t.action + ' · due ' + t.due),
      ...removed.map(action => 'Withdrawn — ' + action)
    ];
    const slack = [meeting.title + ' · ' + meeting.date, ...updates.map(text => '• ' + text)].join('\n');
    const email = ['Subject: ' + meeting.title + ' — follow-up', '', 'Hi team,', '',
      'Here is our recap for ' + meeting.date + '.', '', ...updates.map(s => '– ' + s), '',
      'Please flag any changes to ownership or timing.', 'Thanks!'].join('\n');
    return {id: meeting.id, revision: meeting.revision, tasks, omitted, removed, withdrawals, changes, decisions, slack, email, flags};
  }

  // A preview describes proposed withdrawals. Only this gate can commit one.
  function approve(record, choices = {}, at = new Date().toISOString()) {
    if (!choices || typeof choices !== 'object' || Array.isArray(choices)) throw Error('Invalid review.');
    const {reviewer = 'desk', confirmedWithdrawals = [], privacyReviewed = false, ...edits} = choices;
    if(typeof reviewer!=='string' || !Object.hasOwn(reviewers,reviewer)) throw Error('Choose a listed reviewer.');
    if(typeof privacyReviewed!=='boolean' || (protectedLines(record).length && !privacyReviewed))
      throw Error('Review the masked lines before approval.');
    const packet=prepare(record, edits);
    const required=packet.withdrawals.map(w=>w.key);
    if(!Array.isArray(confirmedWithdrawals) || confirmedWithdrawals.length!==required.length ||
      !required.every(key=>confirmedWithdrawals.includes(key)))
      throw Error('Confirm each proposed withdrawal for this revision.');
    packet.approval={reviewer,at,privacyReviewed,confirmedWithdrawals:required.length};
    return packet;
  }

  function report(records) {
    const totals = {meetings: records.length, awaitingReview: 0, approved: 0, tasks: 0, corrections: 0,
      unresolved: 0, byOwner: Object.create(null)};
    for (const record of records) {
      if (record.packet) {
        totals.approved++;
        for (const task of record.packet.tasks) {
          totals.tasks++;
          totals.byOwner[task.owner] = (totals.byOwner[task.owner] || 0) + 1;
        }
      } else {
        totals.awaitingReview++;
        totals.unresolved += record.tasks.filter(t => !t.owner || !t.due).length;
      }
      totals.corrections += record.lines.filter(l => l.kind === 'correction').length;
    }
    return totals;
  }
  return {ingest, preview, prepare, approve, reviewers, report, withFlags};
})();

if (typeof module !== 'undefined') module.exports = workflow;
