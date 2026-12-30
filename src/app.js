'use strict';

const byId = id => document.getElementById(id);
const dateFormat = new Intl.DateTimeFormat('en-US', {month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'});
const sessions = new Map();
let session;

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function loadRecord(record) {
  session.record = record;
  session.edits = record.tasks.map(({key, owner, due}) => ({key, owner, due, omit: false}));
  session.focus = record.tasks.find(t => t.corrected)?.evidence || [];
}

function logEvent(message) {
  const {revision} = session.record.meeting;
  const entry = {revision, message};
  session.events.unshift(entry);
  drawHistory();
}

function drawHistory() {
  byId('history').replaceChildren(...session.events.map(({revision, message}) => {
    const li = node('li');
    li.append(node('span', 'Rev. ' + revision), node('div', message));
    return li;
  }));
}

function selectMeeting() {
  const id = byId('scenario').value;
  if (!sessions.has(id)) {
    session = {events: []};
    sessions.set(id, session);
    loadRecord(workflow.ingest(null, examples.find(m => id === m.id)).record);
    logEvent('Notes processed · ' + session.record.tasks.length + ' actions extracted');
  } else session = sessions.get(id);
  draw();
}

function draw() {
  const {meeting, lines, tasks} = session.record;
  byId('title').textContent = meeting.title;
  byId('meta').textContent = [dateFormat.format(new Date(meeting.date)),
    meeting.people.length + ' participants', lines.length + ' lines'].join('   ·   ');
  byId('revision').textContent = 'Revision ' + meeting.revision;

  byId('lines').replaceChildren(...lines.map(({number, speaker, text}) => {
    const li = node('li');
    li.tabIndex = -1;
    const initials = speaker.split(/ +/).slice(0, 2).map(s => s[0]).join('');
    const icon = node('span', initials, 'avatar c' + (meeting.people.indexOf(speaker) % 3));
    icon.setAttribute('aria-hidden', 'true');
    const content = node('div');
    content.append(node('strong', speaker), node('p', text));
    li.append(icon, content, node('span', String(number).padStart(2, '0'), 'num'));
    return li;
  }));
  byId('count').textContent = tasks.length;
  byId('rows').replaceChildren(...tasks.map(taskRow));
  for (const item of session.record.cancelled) {
    byId('rows').append(node('p', 'Cancelled · ' + item.action, 'cancelled'));
  }
  if (!tasks.length) byId('rows').append(node('p', 'No active items. Check the notes for unrecognized commitments.', 'cancelled'));
  update();
  drawHistory();
  focusEvidence(session.focus);
}

function focusEvidence(evidence, scroll = false) {
  session.focus = evidence;
  const lines = byId('lines').children;
  for (let i = 0; i < lines.length; i++) lines[i].classList.toggle('active', evidence.includes(i + 1));
  for (const [i, task] of session.record.tasks.entries()) {
    byId('cite-' + i).setAttribute('aria-pressed', String(task.evidence === evidence));
  }
  if (scroll) {
    const target = lines[evidence.at(-1) - 1];
    target.focus({preventScroll: true});
    target.scrollIntoView({block: 'nearest'});
  }
}

function taskRow(task, index) {
  const {meeting, packet} = session.record;
  const edit = session.edits[index];
  const row = node('article');
  const title = node('div', undefined, 'item-title');
  const label = node('label');
  const included = node('input');
  included.type = 'checkbox';
  included.id = 'include-' + index;
  included.checked = !edit.omit;
  included.disabled = Boolean(packet);
  const name = task.action[0].toUpperCase() + task.action.slice(1);
  included.setAttribute('aria-label', 'Include ' + task.action);
  label.append(included, node('span', name));

  const citation = node('button', (task.evidence.length > 1 ? 'Lines ' : 'Line ') + task.evidence.join(', '), 'cite');
  citation.id = 'cite-' + index;
  citation.onclick = () => focusEvidence(task.evidence, true);
  title.append(label, citation);
  const fields = node('div', undefined, 'fields');
  const owner = node('select');
  owner.id = 'owner-' + index;
  owner.setAttribute('aria-label', 'Owner for ' + task.action);
  owner.add(new Option('Assign owner', ''));
  for (const person of meeting.people) owner.add(new Option(person, person));
  owner.value = edit.owner;
  const date = node('input');
  date.id = 'due-' + index;
  date.type = 'date';
  date.min = meeting.date;
  date.max = '2099-12-31';
  date.value = edit.due;
  date.setAttribute('aria-label', 'Due date for ' + task.action);
  fields.append(owner, date);
  const status = node('span', undefined, 'flag');
  status.id = 'flag-' + index;
  fields.append(status);
  included.onchange = owner.onchange = date.onchange = () => {
    Object.assign(edit, {owner: owner.value, due: date.value, omit: !included.checked});
    update();
  };
  row.append(title, fields);
  return row;
}

function update() {
  const {tasks, packet} = session.record;
  let unresolved = 0;
  session.edits.forEach((edit, i) => {
    const owner = byId('owner-' + i);
    const date = byId('due-' + i);
    const flag = byId('flag-' + i);
    const missing = !edit.omit && (!edit.owner || !edit.due || !date.validity.valid);
    if (missing) unresolved++;
    owner.disabled = date.disabled = edit.omit || Boolean(packet);
    owner.classList.toggle('missing', missing && !edit.owner);
    date.classList.toggle('missing', missing && (!edit.due || !date.validity.valid));
    flag.classList.toggle('warning', missing);
    if (edit.omit) flag.textContent = 'Omitted';
    else if (missing) flag.textContent = tasks[i].conflict ? 'Conflict' : !edit.owner ? 'Needs owner' : 'Check date';
    else if (edit.owner !== tasks[i].owner || edit.due !== tasks[i].due) flag.textContent = 'Reviewed';
    else flag.textContent = tasks[i].corrected ? 'Corrected' : 'Matched';
  });
  byId('remaining').textContent = packet ? 'Approved' : unresolved ? unresolved + ' to resolve' : 'Ready to review';
  byId('remaining').classList.toggle('warning', unresolved > 0);
  byId('review').textContent = packet ? 'View drafts' : 'Review drafts';
  byId('review').disabled = false;
  byId('hint').textContent = packet ? 'Approved locally · No messages sent' : 'Slack and email · Drafts only';
  if (!packet) {
    try { workflow.prepare(session.record, {edits: session.edits}); }
    catch (error) {
      byId('review').disabled = true;
      byId('hint').textContent = unresolved ? 'Resolve flagged items or uncheck to omit.' : error.message;
    }
  }
}

byId('scenario').onchange = selectMeeting;
byId('help').onclick = () => byId('guide').showModal();
byId('edit').onclick = () => {
  const {meeting} = session.record;
  byId('people').textContent = 'Speakers · ' + meeting.people.join(', ');
  byId('transcript').value = meeting.transcript;
  byId('editError').textContent = '';
  byId('editor').showModal();
};
byId('process').onclick = () => {
  const {meeting} = session.record;
  try {
    const next = workflow.ingest(session.record, {
      ...meeting, revision: meeting.revision + 1, transcript: byId('transcript').value
    });
    if (next.record.meeting.transcript === meeting.transcript) throw Error('Change at least one line before processing.');
    loadRecord(next.record);
    byId('editor').close();
    logEvent('Revision processed · Drafts require fresh approval');
    draw();
  } catch (error) { byId('editError').textContent = error.message; }
};
byId('review').onclick = () => {
  const {packet} = session.record;
  const draft = packet || workflow.prepare(session.record, {edits: session.edits});
  byId('changes').textContent = ['added','updated','unchanged'].map(change =>
    draft.tasks.filter(t => t.change === change).length + ' ' + change
  ).concat([draft.removed.length + ' withdrawn', draft.omitted.length + ' omitted']).join(' · ');
  byId('slack').textContent = draft.slack;
  byId('email').textContent = draft.email;
  byId('approve').hidden = Boolean(packet);
  byId('drafts').showModal();
  byId('drafts').scrollTop = 0;
};
byId('approve').onclick = () => {
  session.record.packet = workflow.prepare(session.record, {edits: session.edits});
  byId('drafts').close();
  logEvent('Approved locally · One draft packet saved in this tab');
  draw();
};
byId('replay').onclick = () => {
  const result = workflow.ingest(session.record, session.record.meeting);
  if (result.event === 'duplicate') logEvent('Duplicate ignored · No new actions or drafts');
};
byId('export').onclick = () => {
  const {meeting} = session.record;
  const data = {...session, report: workflow.report([session.record])};
  const a = node('a');
  a.download = meeting.id + '-r' + meeting.revision + '.json';
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
for (const close of document.querySelectorAll('.close')) close.onclick = () => close.closest('dialog').close();
selectMeeting();
