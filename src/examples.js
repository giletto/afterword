'use strict';

const examples = [
  {
    id: 'northline', title: 'Northline benefits rollout', date: '2026-10-12', revision: 1,
    people: ['Mara Chen', 'Jules Reed', 'Alex Park'],
    transcript: [
      'Mara Chen: Decision: We’ll open the enrollment portal in two waves.',
      'Jules Reed: I’ll check the eligibility roster by Wednesday.',
      'Alex Park: I’ll share the enrollment guide by Friday.',
      'Jules Reed: Correction: I’ll check the eligibility roster by Thursday.',
      'Mara Chen: Can someone schedule the manager briefing by Monday?',
      'Alex Park: The session will need live captions.'
    ].join('\n')
  },
  {
    id: 'meridian', title: 'Meridian payroll cutover', date: '2026-11-19', revision: 1,
    people: ['Noor Ellis', 'Fran Lane', 'Kai West'],
    transcript: [
      'Noor Ellis: I will reconcile the test run by tomorrow.',
      'Kai West: I’ll reconcile the test run by Tuesday.',
      'Fran Lane: I’ll archive the old import by Monday.',
      'Noor Ellis: Cancel: archive the old import.',
      'Kai West: I’ll update the payroll calendar by 2026-11-25.',
      'Fran Lane: Decision: The existing calendar stays active until sign-off.'
    ].join('\n')
  },
  {
    id: 'fieldnotes', title: 'Fieldnotes support sync', date: '2026-12-30', revision: 1,
    people: ['Rae Song', 'Sam Roy', 'Ana Gates'],
    transcript: [
      'Rae Song: Decision: Keep chat coverage through the holiday.',
      'Sam Roy: I’ll write the escalation guide by tomorrow.',
      'Ana Gates: I’ll update the on-call rota by Friday.',
      'Rae Song: Correction: Sam Roy will update the on-call rota by Saturday.',
      'Rae Song: I can take care of the handover email.'
    ].join('\n')
  },
  {
    id: 'access', title: 'Access handover', date: '2026-12-09', revision: 1,
    people: ['Kei Park', 'Jo Vale'],
    transcript: [
      'Jo Vale: Decision: Use the support portal for all follow-ups.',
      'Kei Park: I will check the access list by Friday.',
      'Jo Vale: Contact the duty desk at help@example.test or +1 202-555-0134.',
      'Kei Park: Employee ID E024 is listed twice.',
      'Jo Vale: I will review the training guide by tomorrow.'
    ].join('\n')
  },
  (typeof module !== 'undefined' ? require('./launch') : JulyLaunch).meeting,
  {
    id: 'vendor', title: 'Vendor handoff', date: '2026-10-07', revision: 1,
    people: ['Mara Chen', 'Jules Reed', 'Alex Park'],
    transcript: [
      'Mara Chen: I will confirm the pickup window by Friday.',
      'Jules Reed: Can you send the revised packing list today?',
      'Alex Park: The carrier has the previous version.',
      'Jules Reed: I can take care of the warehouse briefing.',
      'Alex Park: Please email the contact sheet to desk@example.test.'
    ].join('\n')
  }
];

if (typeof module !== 'undefined') module.exports = examples;
