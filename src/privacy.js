'use strict';

// Limited, deterministic checks for the fictional workflow. Do not rely on
// pattern matching to find every personal detail or to anonymize a document.
const privacy = (() => {
  function mask(value) {
    return value
      .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, '[email removed]')
      .replace(
        /(?<![\d-])(?:\+\d{1,3}[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}(?!\d)/g,
        '[phone removed]',
      )
      .replace(
        /\b(?:employee|staff)[ _-]?(?:id|number)\s*[#:=-]?\s*[A-Z]{0,3}\d{3,12}\b/gi,
        '[staff ID removed]',
      );
  }
  function protectedLine(text) {
    return /\[(?:email|phone|staff ID) removed\]/.test(text) || mask(text) !== text;
  }
  function protectedLines(record) {
    return record.lines.filter((l) => protectedLine(l.text)).map((l) => l.number);
  }
  // No user-supplied strings are copied to this report. The reviewer comes
  // from a fixed fictional roster and cannot be a name supplied in free text.
  function receipt(record) {
    const { meeting, packet, tasks, flags } = record;
    return {
      revision: meeting.revision,
      state: packet ? 'approved' : 'pending',
      active: packet ? packet.tasks.length : tasks.length,
      unassigned: packet ? 0 : tasks.filter((t) => !t.owner || !t.due).length,
      corrected: tasks.filter((t) => t.corrected).length,
      modified: packet?.tasks.filter((t) => t.change === 'updated').length ?? 0,
      omitted: packet?.omitted.length ?? 0,
      withdrawn: packet?.removed.length ?? 0,
      protectedLines: protectedLines(record),
      flaggedLines: [...flags],
      reviewer: packet?.approval?.reviewer ?? null,
      approvedAt: packet?.approval?.at ?? null,
      confirmedWithdrawals: packet?.approval?.confirmedWithdrawals ?? 0,
      privacyReviewed: packet?.approval?.privacyReviewed ?? false,
    };
  }
  return { mask, protectedLine, protectedLines, receipt };
})();
if (typeof module !== 'undefined') module.exports = privacy;
