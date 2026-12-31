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

function lineList(numbers) {
  return (numbers.length === 1 ? 'line ' : 'lines ') + numbers.join(', ');
}

function pausedTasks(n) {
  return n + (n === 1 ? ' task paused' : ' tasks paused');
}

function loadRecord(record) {
  session.findings = Screening.inspect(record);
  session.record = workflow.withFlags(record, {lines: session.findings.map(item => item.line)});
  session.queue = Followups.sync(session.queue, session.record);
  session.lastScan = null;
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
    session = {events: [], receipts: []};
    sessions.set(id, session);
    loadRecord(workflow.ingest(null, examples.find(m => id === m.id)).record);
    const count = session.record.tasks.length;
    logEvent('Notes processed · ' + count + (count === 1 ? ' action extracted' : ' actions extracted'));
  } else session = sessions.get(id);
  draw();
}

function drawFindings() {
  const approved = Boolean(session.record.packet);
  byId('findings').hidden = !session.findings.length;
  byId('flagHeading').textContent = approved ? 'Reviewed as notes' : 'Possible commitments';
  byId('explain').textContent = approved
    ? 'The reviewer left these lines out of the drafts.'
    : 'A local model flagged these lines. They stay out of drafts unless you confirm the work and revise the notes.';
  byId('suggestions').replaceChildren(...session.findings.map(({line, cues}) => {
    const button = node('button', 'Line ' + line + ' · ' + cues.map(c => '“' + c + '”').join(', '));
    button.onclick = () => focusEvidence([line], true);
    return button;
  }));
}

function draw() {
  const {meeting, lines, tasks} = session.record;
  byId('title').textContent = meeting.title;
  byId('meta').textContent = [dateFormat.format(new Date(meeting.date)),
    meeting.people.length + ' participants', lines.length + ' lines'].join('   ·   ');
  byId('revision').textContent = 'Revision ' + meeting.revision;

  const masked = privacy.protectedLines(session.record);
  byId('maskNotice').hidden = !masked.length;
  byId('maskNotice').textContent = masked.length
    ? 'Contact or staff details masked on ' + lineList(masked) + '. Review before approval.' : '';
  const july = meeting.id === 'northline-launch';
  const briefing = july ? 'brief the managers' : 'schedule the manager briefing';
  const guide = july ? 'publish the enrollment guide' : 'share the enrollment guide';
  byId('nextStep').hidden = !((meeting.id === 'northline' || july) && meeting.revision === 1 &&
    session.record.packet?.tasks.some(t => t.key === briefing) &&
    session.record.packet.tasks.some(t => t.key === guide));
  byId('nextStep').querySelector('span').textContent = july
    ? 'Try a revised guide deadline and a cancelled manager briefing.'
    : 'Try a date change and a missing commitment in the next revision.';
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
  drawFindings();
  byId('count').textContent = tasks.length;
  byId('rows').replaceChildren(...tasks.map(taskRow));
  for (const item of session.record.cancelled) {
    byId('rows').append(node('p', 'Cancelled · ' + item.action, 'cancelled'));
  }
  if (!tasks.length) byId('rows').append(node('p', 'No active items. Check the notes for unrecognized commitments.', 'cancelled'));
  update();
  drawHistory();
  drawQueueBar();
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
    try { workflow.preview(session.record, {edits: session.edits}); }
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
byId('editor').onclose = () => { byId('transcript').value = ''; };
byId('correction').onclick = () => {
  byId('edit').click();
  byId('transcript').value = session.record.meeting.id === 'northline-launch'
    ? JulyLaunch.replacement.transcript
    : session.record.meeting.transcript.replace('by Friday', 'by Tuesday')
    .split('\n').filter(line => !line.includes('manager briefing')).join('\n');
};
byId('process').onclick = () => {
  const {meeting} = session.record;
  try {
    const next = workflow.ingest(session.record, {
      ...meeting, revision: meeting.revision + 1, transcript: byId('transcript').value
    });
    if (next.record.meeting.transcript === meeting.transcript) throw Error('Change at least one line before processing.');
    session.receipts.push(privacy.receipt(session.record));
    loadRecord(next.record);
    byId('editor').close();
    logEvent('Revision processed · Drafts require fresh approval');
    draw();
  } catch (error) { byId('editError').textContent = error.message; }
};
const reasons = {
  cancelled: 'cancelled in the notes',
  omitted: 'omitted during review',
  absent: 'missing from the revised notes'
};
for (const [key, name] of Object.entries(workflow.reviewers)) {
  if (key !== 'desk') byId('reviewer').add(new Option(name, key));
}

function confirmation(id, text) {
  const label = node('label');
  const input = node('input');
  input.type = 'checkbox';
  input.id = id;
  input.onchange = updateApproval;
  label.append(input, node('span', text));
  byId('confirmations').append(label);
  return input;
}

function updateApproval() {
  byId('approve').disabled = Boolean(document.querySelector('#confirmations input:not(:checked)'));
}

byId('reviewer').onchange = () => {
  for (const input of byId('confirmations').querySelectorAll('input')) input.checked = false;
  updateApproval();
};

function drawReview(draft) {
  const approved = Boolean(session.record.packet);
  byId('diff').replaceChildren();
  byId('confirmations').replaceChildren();
  byId('approvalError').textContent = '';
  for (const {action, before, after} of draft.changes) {
    byId('diff').append(node('p', 'Updated · ' + action + ' — ' + before.owner + ' (' + before.due +
      ') → ' + after.owner + ' (' + after.due + ')', 'updated'));
  }
  draft.withdrawals.forEach(({key, action, reason, owner, due}, index) => {
    byId('diff').append(node('p', (approved ? 'Withdrawn' : 'Proposed withdrawal') + ' · ' + action +
      ' — ' + owner + ' (' + due + '), ' + reasons[reason] + '.'));
    if (!approved) confirmation('withdraw-' + index, 'Confirm withdrawal of “' + action + '”.').dataset.key = key;
  });
  const masked = privacy.protectedLines(session.record);
  if (!approved && draft.flags.length) {
    for (const line of draft.flags) {
      byId('diff').append(node('p', 'Outside the drafts · Line ' + line + ' — ' + session.record.lines[line - 1].text));
    }
    confirmation('flagsCheck', 'I reviewed the possible commitments and agree to leave them as notes.');
  }
  if (!approved && masked.length) confirmation('privacyCheck',
    'I reviewed the masked details on ' + lineList(masked) + ' and checked the drafts for other personal data.');
  byId('approvedDrafts').hidden = !approved;
  byId('approvalForm').hidden = approved;
  if (approved) {
    byId('approvedBy').textContent = 'Revision ' + draft.revision + ' approved locally by ' +
      workflow.reviewers[draft.approval.reviewer] + ' · ' + new Date(draft.approval.at).toLocaleString();
  }
  updateApproval();
}

byId('review').onclick = () => {
  const {packet} = session.record;
  const draft = packet || workflow.preview(session.record, {edits: session.edits});
  byId('changes').textContent = ['added','updated','unchanged'].map(change =>
    draft.tasks.filter(t => t.change === change).length + ' ' + change
  ).concat([draft.removed.length + (packet ? ' withdrawn' : ' to withdraw'), draft.omitted.length + ' omitted']).join(' · ');
  byId('slack').textContent = draft.slack;
  byId('email').textContent = draft.email;
  drawReview(draft);
  byId('drafts').showModal();
  byId('drafts').scrollTop = 0;
};
byId('approve').onclick = () => {
  try {
    const reviewer = byId('reviewer').value;
    const confirmedWithdrawals = [...document.querySelectorAll('#confirmations input[data-key]:checked')]
      .map(input => input.dataset.key);
    session.record.packet = workflow.approve(session.record, {
      edits: session.edits, reviewer, confirmedWithdrawals,
      acknowledged: byId('flagsCheck')?.checked ?? false,
      privacyReviewed: byId('privacyCheck')?.checked ?? false
    });
    session.queue = Followups.sync(session.queue, session.record);
    byId('drafts').close();
    logEvent('Approved locally by ' + workflow.reviewers[reviewer] + ' · No messages sent');
    draw();
  } catch (error) { byId('approvalError').textContent = error.message; }
};
byId('replay').onclick = () => {
  const result = workflow.ingest(session.record, session.record.meeting);
  if (result.event === 'duplicate') logEvent('Duplicate ignored · No new actions or drafts');
};
function download(type, data) {
  const {meeting} = session.record;
  const a = node('a');
  a.download = meeting.id + '-r' + meeting.revision + '-' + type + '.json';
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
byId('export').onclick = () => {
  download('audit', {revisions: [...session.receipts, privacy.receipt(session.record)]});
};
byId('downloadDrafts').onclick = () => {
  const {packet} = session.record;
  if (packet) download('drafts', {revision: packet.revision, slack: packet.slack, email: packet.email});
};
function drawQueueBar() {
  const q = Followups.summary(session.queue);
  byId('queueBar').hidden = !q.approved && !q.paused;
  byId('queueState').textContent = !q.approved ? pausedTasks(q.paused) + ' while this revision is under review.'
    : q.due + ' due · ' + q.overdue + ' overdue · ' + q.waiting + ' waiting · ' + q.done + ' done';
  byId('showQueue').textContent = q.approved ? 'Check deadlines' : 'Review pause';
}

function drawQueue() {
  const {queue, record, lastScan} = session;
  const view = Followups.summary(queue);
  byId('queueRevision').textContent = 'Follow-ups / Revision ' + view.revision;
  byId('schedule').hidden = !view.approved;
  byId('queueRows').replaceChildren();
  byId('scanError').textContent = '';
  byId('scanResult').textContent = '';
  byId('routeExport').disabled = !lastScan;
  if (!view.approved) {
    byId('queueInfo').textContent = (view.paused ? pausedTasks(view.paused) + '. ' : '') +
      'Approve the current drafts to check deadlines. A pending revision blocks earlier reminders.';
    return;
  }
  byId('queueInfo').textContent = 'Owners get a reminder on the due date. Late work goes to Operations. All messages stay in drafts.';
  byId('scanResult').textContent = lastScan
    ? lastScan.asOf + ' · ' + lastScan.staged + ' new · ' + lastScan.routes.length + ' active · ' +
      lastScan.retired + ' retired to date'
    : 'Choose a date to stage reminders for this approval.';
  const drafts = Followups.drafts(queue, record);
  const states = {done:'Done', waiting:'Waiting', due:'Owner reminder', overdue:'Escalated'};
  for (const [i, slot] of queue.slots.entries()) {
    const task = record.packet.tasks[i];
    const li = node('li');
    const header = node('div', undefined, 'queue-line');
    header.append(node('b', task.action), node('span', states[slot.state], 'queue-tag ' + slot.state));
    li.append(header, node('small', slot.ref + ' · ' + task.owner + ' · ' + task.due));
    const draft = drafts.find(d => d.ref === slot.ref);
    if (draft) li.append(node('p', draft.text, 'reminder-copy'));
    if (lastScan && slot.state !== 'done') {
      const done = node('button', 'Mark done', 'plain complete');
      done.setAttribute('aria-label', 'Mark done · ' + task.action);
      done.disabled = lastScan.asOf !== byId('asOf').value;
      done.onclick = () => scanReminders([slot.ref]);
      li.append(done);
    }
    byId('queueRows').append(li);
  }
  if (!queue.slots.length) byId('queueRows').append(node('li', 'No active commitments for this revision.'));
}

function scanReminders(complete = []) {
  const control = byId('asOf');
  const {id, revision} = session.record.meeting;
  try {
    const {queue, receipt} = Followups.scan(session.queue, session.record, {
      id, revision, asOf: control.value, complete
    });
    session.queue = queue;
    session.lastScan = receipt;
    control.min = queue.asOf;
    drawQueue();
    drawQueueBar();
    if (complete.length) byId('scan').focus({preventScroll:true});
    logEvent('Deadline scan · ' + receipt.asOf + ' · ' + receipt.staged + ' staged · ' +
      receipt.replaced + ' retired · ' + receipt.done + ' done');
  } catch (error) {
    byId('scanError').textContent = error.message;
  }
}

byId('showQueue').onclick = byId('follow').onclick = () => {
  const {record, queue} = session;
  const control = byId('asOf');
  const first = record.packet?.tasks.map(t => t.due).sort()[0];
  control.min = [record.meeting.date, queue.asOf || ''].sort().at(-1);
  control.value = queue.asOf || first || control.min;
  if (control.value < control.min) control.value = control.min;
  control.oninput();
  drawQueue();
  byId('reminders').showModal();
  byId('reminders').scrollTop = 0;
};
byId('asOf').oninput = () => {
  const control = byId('asOf');
  byId('advance').disabled = !control.validity.valid || control.value === control.max;
  for (const done of byId('queueRows').querySelectorAll('button.complete')) {
    done.disabled = control.value !== session.lastScan?.asOf;
  }
  byId('scanError').textContent = '';
};
byId('scan').onclick = () => scanReminders();
byId('advance').onclick = () => {
  const control = byId('asOf');
  control.stepUp();
  control.oninput();
  scanReminders();
};
byId('routeExport').onclick = () => {
  if (session.lastScan && session.record.packet) download('routes', session.lastScan);
};
byId('reminders').onclose = () => {
  byId('queueRows').replaceChildren();
  byId('scanResult').textContent = '';
};
for (const close of document.querySelectorAll('.close')) close.onclick = () => close.closest('dialog').close();
const params = new URLSearchParams(location.search);
if (params.get('case') === 'launch') byId('scenario').value = 'northline-launch';
if (params.get('case') === 'vendor') byId('scenario').value = 'vendor';
if (location.protocol === 'file:' && params.has('offline')) {
  byId('launchRoom').href = '../cutover/launch/index.html?offline#revision';
  byId('storyLink').href = '../cutover/replay/index.html?offline#lost/meeting';
  byId('vendorLink').href = '?offline&case=vendor';
}
selectMeeting();
if (params.get('explore') === 'model') byId('tryModel').click();
