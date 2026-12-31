'use strict';

const Benchmark = (() => {
  const model = typeof module === 'undefined' ? Screening : require('../src/screen');

  // Separate fictional development examples include deliberate ambiguities.
  // The label asks whether a human should look again for a missed commitment.
  const review = [
    'Could you check our delivery window?',
    'Can you review the carrier contract?',
    'I can take care of the roster export.',
    'I can cover reception tomorrow morning.',
    'Let me handle the handover meeting.',
    'Would you mind sharing the timeline?',
    'Happy to follow up after the workshop.',
    'Please send our partner the corrected list.',
    'Could somebody pick up the Friday call?',
    'Who can take ownership of testing?',
    'I can ask the broker for a copy.',
    'Can anyone send the final revision?',
    'I am volunteering to run the next briefing.',
    'Leave the migration with me.',
    'How about I do the first pass?',
    'Put me down for the next review.',
  ];
  const leave = [
    'The roster went out yesterday.',
    'We already received the export.',
    'No further action is needed on the call.',
    'I have checked the revised plan.',
    'We do not need a second briefing.',
    'The workshop needs an accessible room.',
    'The new timeline is in the shared folder.',
    'I can see the corrected list now.',
    'Please do not email that draft.',
    'You can find the review online.',
    'I cannot cover the desk this week.',
    'I can read the screen again now.',
    'Our delivery is still on time.',
    'Can you hear me clearly?',
    'I am happy with the proposed solution.',
    'Is there a problem with the contract?',
  ];

  // Trial cutoffs are confined to these development lines. Operational flags
  // always use the fixed threshold in screen.js, including after a reset.
  function compare(threshold = model.threshold) {
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)
      throw Error('Expected a threshold between zero and one.');
    const rows = [];
    const counts = { truePositive: 0, trueNegative: 0, falsePositive: 0, falseNegative: 0 };
    for (const [expected, lines] of [
      [true, review],
      [false, leave],
    ]) {
      for (const text of lines) {
        const result = model.classify(text);
        if (!result) throw Error('Masked content cannot be an evaluation example.');
        const flag = result.score >= threshold;
        const outcome = (flag === expected ? 'true' : 'false') + (flag ? 'Positive' : 'Negative');
        counts[outcome]++;
        rows.push({ text, expected, score: result.score, flag, outcome });
      }
    }
    return { training: model.trainingSize, threshold, evaluated: rows.length, ...counts, rows };
  }

  function evaluate() {
    const { rows, ...summary } = compare();
    const errors = rows
      .filter((row) => row.expected !== row.flag)
      .map(({ outcome, text }) => ({ outcome, text }));
    return { ...summary, errors };
  }

  return { evaluate, compare };
})();
if (typeof module !== 'undefined') {
  if (require.main === module) console.log(JSON.stringify(Benchmark.evaluate(), null, 2));
  module.exports = Benchmark;
}
