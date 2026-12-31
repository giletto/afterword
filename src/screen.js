'use strict';

// Only fictional sentences enter training. Meeting data is inference-only.
const Screening = (() => {
  const { protectedLine } = typeof module !== 'undefined' ? require('./privacy') : privacy;
  const requests = [
    'Could you send the agenda before lunch?',
    'Can you check the balances for me?',
    'Could we get the new schedule out by Monday?',
    'Will you please ask the desk to confirm?',
    'Please check the address list this afternoon.',
    'Would you update that page?',
    'Can we get a copy of the report today?',
    'Could somebody check with the vendor?',
    'Who can take the next shift?',
    'Can anyone cover the inbox?',
    'Please send a reminder on Thursday.',
    'Could you take another look at the plan?',
    'Would someone check the remaining files?',
    'Would you mind confirming the booking?',
    'Can you chase this with the team tomorrow?',
    'Please follow up with payroll.',
    'Could you review the revised note by Friday?',
    'Can you get the final numbers for Monday?',
    'Please ask for an updated quote.',
    'Can we have the corrections before noon?',
    'I can check the files after lunch.',
    'I can take care of the agenda.',
    'I can send out that note.',
    'I can get those figures for you.',
    'I can take over the supplier calls.',
    'Let me handle the access review.',
    'Let me check with the client.',
    'Leave the schedule with me.',
    'I can look into the issue today.',
    'I can draft the report for tomorrow.',
    'I can pick this up on Monday.',
    'Let me follow up with the vendor.',
    'I can take care of the next review.',
    'Happy to handle the request myself.',
    'Leave that with me.',
    'Let me get back to you on Friday.',
    'I can set up the training.',
    'I can take the first shift.',
    'Happy to check those details.',
    'Happy to send a revised copy.',
  ];
  const context = [
    'The report is already in the folder.',
    'I checked the address list yesterday.',
    'The request has been closed.',
    'Can the system send reminders?',
    'We can see the new schedule now.',
    'That was a useful review.',
    'The new figures were sent on Monday.',
    'The plan looks good to me.',
    'Nothing else needs to change.',
    'There is no need to follow up.',
    'The office is closed tomorrow.',
    'I already sent the draft.',
    'Do we have any questions?',
    'The session needs a longer break.',
    'I cannot take that shift.',
    'We checked with the vendor last week.',
    'The booking was confirmed this morning.',
    'You can find the numbers in the report.',
    'What time is the meeting?',
    'Nobody needs to contact payroll.',
    'I did not ask for a copy.',
    'The review is complete.',
    'The page is up to date.',
    'The next shift starts at noon.',
    'That issue was resolved.',
    'I cannot help with the report.',
    'I am happy with the result.',
    'No reminder is needed.',
    'We already have a copy of the schedule.',
    'The update went out before lunch.',
    'Good to see you again.',
    'The supplier called us yesterday.',
    'We do not need another quote.',
    'Friday is a holiday.',
    'The system can take care of that automatically.',
    'I can see the file now.',
    'It is good to have the team together.',
    'I am away until Monday.',
    'The training will need a projector.',
    'Please do not send a second copy.',
  ];
  const threshold = 0.63;
  const sigmoid = (n) => 1 / (1 + Math.exp(-n));

  function terms(text) {
    const words = text.toLowerCase().match(/[a-z]+/g) || [];
    const pairs = words.slice(1).map((w, i) => words[i] + ' ' + w);
    return [...new Set([...words, ...pairs])];
  }

  // Full-batch logistic regression with binary features and L2 regularization.
  // Fixed iteration count and no random initialization keep results reproducible.
  function train() {
    const rows = [context, requests].flatMap((lines, label) =>
      lines.map((text) => ({ label, keys: terms(text) })),
    );
    const weights = new Map(rows.flatMap(({ keys }) => keys.map((k) => [k, 0])));
    let bias = 0;
    for (let epoch = 0; epoch < 160; epoch++) {
      const gradient = new Map();
      let delta = 0;
      for (const { label, keys } of rows) {
        const logit = keys.reduce((sum, k) => sum + weights.get(k), bias);
        const residual = label - sigmoid(logit);
        delta += residual;
        for (const k of keys) gradient.set(k, (gradient.get(k) || 0) + residual);
      }
      bias += delta / rows.length;
      for (const [k, weight] of weights) {
        weights.set(k, weight + gradient.get(k) / rows.length - 0.006 * weight);
      }
    }
    return { bias, weights };
  }

  let model;
  function classify(text) {
    if (protectedLine(text)) return null;
    model ??= train();
    const { weights, bias } = model;
    const seen = terms(text).filter((k) => weights.has(k));
    const logit = seen.reduce((sum, k) => sum + weights.get(k), bias);
    const score = sigmoid(logit);
    // Show contributing phrases only from the training vocabulary.
    const positives = seen.filter((k) => weights.get(k) > 0).sort((a, b) => weights.get(b) - weights.get(a));
    const pairs = positives.filter((k) => k.includes(' '));
    return { score, cues: (pairs.length ? pairs : positives).slice(0, 2) };
  }

  function assess(text) {
    const result = classify(text);
    if (!result || result.score < threshold) return { flag: false, cues: [] };
    return { flag: true, cues: result.cues };
  }

  function inspect(record) {
    if (record.packet) throw Error('Review a pending revision only.');
    const findings = [];
    for (const line of record.lines) {
      if (line.kind !== 'note') continue;
      const { flag, cues } = assess(line.text);
      if (flag) findings.push({ line: line.number, cues });
    }
    return findings;
  }

  function annotate(record) {
    return { flags: inspect(record).map((f) => f.line) };
  }

  return Object.freeze({
    inspect,
    annotate,
    assess,
    classify,
    threshold,
    trainingSize: requests.length + context.length,
  });
})();
if (typeof module !== 'undefined') module.exports = Screening;
