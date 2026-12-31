'use strict';

// Only opaque task slots and routing state live here. Text and owners come
// from the current approval, never from a previous reminder or the caller.
const Followups = (() => {
  function day(value) {
    return (
      typeof value === 'string' &&
      /^20\d\d-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value
    );
  }

  function sync(previous, record) {
    const { id, revision } = record.meeting;
    const { packet, baseline } = record;
    if (
      previous &&
      (id !== previous.id ||
        revision < previous.revision ||
        (revision === previous.revision && previous.approved && !packet))
    ) {
      throw Error('Cannot move reminders to an older or unrelated meeting.');
    }
    if (previous?.revision === revision && previous.approved === Boolean(packet)) return previous;
    const next = {
      id,
      revision,
      approved: Boolean(packet),
      asOf: previous?.asOf ?? null,
      retired: previous?.retired ?? 0,
      slots: previous?.slots ?? [],
    };
    // Pending notes freeze reminders. Keep the last approved slots across
    // multiple pending revisions so an unchanged commitment keeps its ID.
    if (!packet) return next;
    const kept = new Set();
    next.slots = packet.tasks.map((task, index) => {
      const match = baseline.findIndex(
        (prior) => prior.key === task.key && prior.owner === task.owner && prior.due === task.due,
      );
      const old = previous?.slots[match];
      if (old) {
        kept.add(old.ref);
        return old;
      }
      return { ref: 'R' + revision + '-T' + (index + 1), state: 'waiting' };
    });
    next.retired += (previous?.slots || []).filter((s) => !kept.has(s.ref) && active(s)).length;
    return next;
  }

  const active = (slot) => slot.state === 'due' || slot.state === 'overdue';
  function summary(queue) {
    const counts = { waiting: 0, due: 0, overdue: 0, done: 0, paused: 0 };
    for (const slot of queue.slots) {
      if (!queue.approved && slot.state !== 'done') counts.paused++;
      else counts[slot.state]++;
    }
    return {
      revision: queue.revision,
      approved: queue.approved,
      asOf: queue.asOf,
      ...counts,
      retired: queue.retired,
    };
  }

  function current(queue, record) {
    if (
      !record.packet ||
      !queue.approved ||
      queue.id !== record.meeting.id ||
      queue.revision !== record.meeting.revision ||
      queue.slots.length !== record.packet.tasks.length
    ) {
      throw Error('Reminders are paused until the current revision is approved.');
    }
  }

  function scan(queue, record, request) {
    current(queue, record);
    if (
      !request ||
      Object.getPrototypeOf(request) !== Object.prototype ||
      Object.keys(request).some((k) => !['id', 'revision', 'asOf', 'complete'].includes(k)) ||
      request.id !== queue.id ||
      request.revision !== queue.revision
    ) {
      throw Error('Use the current meeting ID and approved revision.');
    }
    const { asOf, complete = [] } = request;
    if (!day(asOf) || asOf < record.meeting.date || (queue.asOf && asOf < queue.asOf))
      throw Error('Choose a valid date on or after the meeting and last scan.');
    if (
      !Array.isArray(complete) ||
      new Set(complete).size !== complete.length ||
      complete.some((ref) => !queue.slots.some((slot) => slot.ref === ref))
    ) {
      throw Error('Use distinct task references from this approval.');
    }
    let staged = 0,
      retired = 0;
    const slots = queue.slots.map((slot, index) => {
      const task = record.packet.tasks[index];
      const state =
        slot.state === 'done' || complete.includes(slot.ref)
          ? 'done'
          : asOf > task.due
            ? 'overdue'
            : asOf === task.due
              ? 'due'
              : 'waiting';
      if (state === slot.state) return slot;
      const next = { ref: slot.ref, state };
      if (active(slot)) retired++;
      if (active(next)) staged++;
      return next;
    });
    const next = { ...queue, asOf, slots, retired: queue.retired + retired };
    const routes = slots.filter(active).map(({ ref, state }) => ({
      ref,
      key: ref + '-' + state,
      route: state === 'due' ? 'owner' : 'operations',
    }));
    return { queue: next, receipt: { ...summary(next), staged, replaced: retired, routes } };
  }

  // Materialize only when a consumer asks for current, approved drafts.
  function drafts(queue, record) {
    current(queue, record);
    return queue.slots.flatMap((slot, i) => {
      if (!active(slot)) return [];
      const task = record.packet.tasks[i];
      const lead = slot.state === 'due' ? 'Due today' : 'Overdue · review with Operations';
      return [{ ref: slot.ref, text: lead + ' — ' + task.owner + ' · ' + task.action + ' · ' + task.due }];
    });
  }
  return { sync, scan, summary, drafts };
})();
if (typeof module !== 'undefined') module.exports = Followups;
