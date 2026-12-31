'use strict';

const JulyLaunch = (() => {
  const meeting = {
    id: 'northline-launch',
    title: 'Northline launch review',
    date: '2026-06-29',
    revision: 1,
    people: ['Mara Chen', 'Jules Reed', 'Alex Park'],
    transcript: [
      'Mara Chen: Decision: Confirm the policy before publishing the guide.',
      'Jules Reed: I will check the eligibility roster by Wednesday.',
      'Alex Park: I will publish the enrollment guide by Thursday.',
      'Mara Chen: Can someone brief the managers by Friday?',
      'Jules Reed: Employee ID E1041 needs a review with payroll@example.test.',
    ].join('\n'),
  };
  const replacement = {
    ...meeting,
    revision: 2,
    transcript: [
      'Mara Chen: Decision: Confirm the policy before publishing the guide.',
      'Jules Reed: I will check the eligibility roster by Wednesday.',
      'Alex Park: Correction: I will publish the enrollment guide by Wednesday.',
      'Mara Chen: Cancel: brief the managers.',
    ].join('\n'),
  };
  return { meeting, replacement };
})();
if (typeof module !== 'undefined') module.exports = JulyLaunch;
