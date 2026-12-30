'use strict';

const assert = require('node:assert/strict');

module.exports = async (page, { audit, download }) => {
  const value = (selector) => page.locator(selector).innerText();
  const disabled = (selector) => page.locator(selector).isDisabled();
  assert.ok(await disabled('#review'));
  await page.click('#cite-0');
  assert.equal(await page.locator('#lines .active').count(), 2);
  await page.selectOption('#owner-2', 'Mara Chen');
  await page.click('#review');
  assert.match(await value('#slack'), /Mara Chen/);
  assert.match(await value('#changes'), /3 added/);
  await audit(page, 'draft review');
  await page.selectOption('#reviewer', 'mina');
  await page.click('#approve');
  await page.click('#replay');
  await page.click('#replay');
  assert.equal((await value('#history')).match(/Duplicate ignored/g).length, 2);
  const first = await download(page, '#export');
  assert.equal(first.revisions.length, 1);
  assert.equal(first.revisions[0].active, 3);
  assert.equal(first.revisions[0].reviewer, 'mina');
  assert.doesNotMatch(JSON.stringify(first), /Mara|Alex|Northline|eligibility|manager|transcript/i);
  await page.click('#review');
  assert.match(await value('#approvedBy'), /Mina Shah/);
  const drafts = await download(page, '#downloadDrafts');
  assert.deepEqual(Object.keys(drafts), ['revision', 'slack', 'email']);
  assert.match(drafts.email, /manager briefing/);
  await page.keyboard.press('Escape');
  await page.click('#edit');
  await page.click('#process');
  assert.match(await value('#editError'), /Change/);
  await page.keyboard.press('Escape');
  await page.click('#correction');
  await page.click('#process');
  assert.match(await value('#revision'), /2/);
  assert.equal(await page.locator('#nextStep').isVisible(), false);
  await page.click('#review');
  assert.match(await value('#changes'), /1 updated.*1 to withdraw/);
  assert.match(await value('#diff'), /2026-10-16.*2026-10-13/);
  assert.match(await value('#diff'), /manager briefing.*missing/);
  assert.ok(await disabled('#approve'));
  await audit(page, 'withdrawal confirmation');
  await page.check('#withdraw-0');
  await page.keyboard.press('Escape');
  await page.click('#review');
  assert.ok(await disabled('#approve'), 'acknowledgement must reset with a new preview');
  await page.check('#withdraw-0');
  await page.click('#approve');
  const second = await download(page, '#export');
  assert.deepEqual(
    second.revisions.map((r) => [r.active, r.modified, r.confirmedWithdrawals]),
    [
      [3, 0, 0],
      [2, 1, 1],
    ],
  );
  await page.selectOption('#scenario', 'meridian');
  assert.match(await value('#rows'), /Conflict/);
  assert.ok(await disabled('#review'));
  await page.selectOption('#scenario', 'fieldnotes');
  assert.equal(await disabled('#review'), false);
  await page.selectOption('#scenario', 'access');
  assert.match(await value('#maskNotice'), /3, 4/);
  assert.doesNotMatch(await value('#lines'), /help@example|555-0134|E024/);
  await page.click('#review');
  assert.ok(await disabled('#approve'));
  await audit(page, 'privacy confirmation');
  await page.check('#privacyCheck');
  await page.selectOption('#reviewer', 'jordan');
  assert.ok(await disabled('#approve'));
  assert.equal(await page.isChecked('#privacyCheck'), false);
  await page.check('#privacyCheck');
  await page.click('#approve');
  const auditFile = await download(page, '#export');
  assert.equal(auditFile.revisions[0].privacyReviewed, true);
  assert.doesNotMatch(JSON.stringify(auditFile), /Kei|Jo Vale|access|help@example|555-0134|E024/);
  await page.selectOption('#scenario', 'northline');
  assert.match(await value('#remaining'), /Approved/);
  await page.reload();
  assert.match(await value('#revision'), /1/);
  assert.ok(await disabled('#review'));
};
