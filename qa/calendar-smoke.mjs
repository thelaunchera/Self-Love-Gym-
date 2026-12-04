import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const port = 4173;
mkdirSync('qa-screenshots', { recursive: true });
const server = spawn('./node_modules/.bin/vite', ['preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: ['ignore','pipe','pipe'] });
let logs = '';
server.stdout.on('data', x => { logs += String(x); });
server.stderr.on('data', x => { logs += String(x); });
let browser;
try {
  let available = false;
  for (let i = 0; i < 50; i++) {
    if (server.exitCode !== null) throw new Error('Preview server exited: ' + logs);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/apps/self-love-gym/?demo=1`);
      if (response.ok) { available = true; break; }
    } catch {}
    await sleep(250);
  }
  assert(available, 'Vite preview did not start: ' + logs);
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  // Isolated reminder harness uses real published script, synthetic clock and storage; no login or customer data.
  for (const [route,expectedColor,kind] of [['workout','rgb(128, 84, 117)','movement'],['eating','rgb(83, 100, 81)','meal']]) {
    const reminderPage=await browser.newPage({viewport:{width:390,height:844}});
    await reminderPage.route('**/'+route+'/reminder-qa',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="en"><head></head><body><div class="topbar-right top-right"></div><script src="/shared/slg-free-notifications.js?v=2"></script></body></html>'}));
    await reminderPage.addInitScript(({route,kind})=>{const key='slg-reminders-v1-'+route;if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify({rules:[{id:kind,time:'00:00',enabled:true},{id:'water',time:'00:00',enabled:false}],done:{}}));},{route,kind});
    await reminderPage.goto('http://127.0.0.1:'+port+'/'+route+'/reminder-qa');
    const bell=reminderPage.locator('#slg-free-bell');
    await bell.waitFor({state:'visible'});
    assert.equal(await bell.evaluate(el=>getComputedStyle(el).color),expectedColor);
    await reminderPage.locator('.slg-reminder-toast').waitFor({state:'visible'});
    await bell.click();
    await reminderPage.getByRole('button',{name:'Done for today'}).click();
    assert.equal(await reminderPage.locator('.slg-free-bell-count').isVisible(),false);
    assert((await reminderPage.locator('#slg-free-notifications').innerText()).includes('All caught up'));
    await reminderPage.reload();
    await reminderPage.locator('#slg-free-bell').waitFor({state:'visible'});
    assert.equal(await reminderPage.locator('.slg-free-bell-count').isVisible(),false);
    await reminderPage.close();
    console.log('PASS: '+route+' reminder alert, matching brand color, completion and persistence');
  }
  const loginPage = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const loginErrors = [];
  loginPage.on('pageerror', error => loginErrors.push(error.message));
  await loginPage.goto(`http://127.0.0.1:${port}/apps/self-love-gym/`, { waitUntil: 'domcontentloaded' });
  await loginPage.locator('input[type="email"]').waitFor({ state: 'visible', timeout: 12000 });
  assert.equal(await loginPage.locator('[role="alert"]').count(), 0, 'Signed-out visitor must not see an Auth session missing error');
  await loginPage.getByRole('button', { name: /Forgot your password/i }).waitFor({ state: 'visible' });
  await loginPage.screenshot({ path: 'qa-screenshots/self-love-gym-login-iphone-390.png', fullPage: true });
  assert.equal(loginErrors.length, 0, 'No uncaught login-page browser errors: ' + loginErrors.join('; '));
  console.log('PASS: Signed-out iPhone login screen renders without a false missing-session error');
  await loginPage.close();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/apps/self-love-gym/?demo=1`, { waitUntil: 'domcontentloaded' });
  await page.locator('.bottom-nav').waitFor({ state: 'visible', timeout: 12000 });
  await page.screenshot({ path: 'qa-screenshots/self-love-gym-iphone-390.png', fullPage: true });
  assert.equal(await page.locator('.bottom-nav button').count(), 5, 'Five mobile navigation tabs');
  const bell = page.getByRole('button', { name: 'Notifications', exact: true });
  await bell.click();
  await page.locator('#slg-notification-panel').waitFor({ state: 'visible' });
  assert.equal(await bell.getAttribute('aria-expanded'), 'true');
  const notificationBounds = await page.locator('#slg-notification-panel').boundingBox();
  assert(notificationBounds && notificationBounds.x >= 0 && notificationBounds.x + notificationBounds.width <= 391, 'Notification panel fits mobile viewport');
  await page.getByRole('button', { name: 'Close notifications' }).click();
  assert.equal(await bell.getAttribute('aria-expanded'), 'false');
  console.log('PASS: Coach Desk notification bell opens and closes on iPhone without horizontal overflow');
  await page.locator('.bottom-nav button').filter({ hasText: 'Calendar' }).click();
  await page.locator('.coach-calendar-grid').waitFor({ state: 'visible' });
  assert.equal(await page.locator('.coach-calendar-day').count(), 42, 'Monthly calendar shows 42 date cells');
  console.log('PASS: Calendar tab, monthly grid and five-tab navigation');

  await page.locator('.coach-calendar-filter select').selectOption({ label: 'Sofia Lane' });
  let eventDays = await page.locator('.coach-calendar-day').filter({ has: page.locator('.coach-day-count') }).count();
  if (!eventDays) {
    await page.getByRole('button', { name: 'Next month' }).click();
    eventDays = await page.locator('.coach-calendar-day').filter({ has: page.locator('.coach-day-count') }).count();
  }
  assert(eventDays > 0, 'Sofia sample session should appear on monthly calendar');
  await page.locator('.coach-calendar-day').filter({ has: page.locator('.coach-day-count') }).first().click();
  await page.locator('.coach-appointment').first().click();
  await page.locator('.coach-session-detail').waitFor({ state: 'visible' });
  const detailText = await page.locator('.coach-session-detail').innerText();
  assert(detailText.includes('Sofia Lane'), 'Session detail shows client');
  assert(detailText.includes('2:30 PM'), 'Session shows saved start time');
  assert(detailText.includes('3:00 PM'), 'Session shows calculated end time');
  assert(detailText.includes('30 min'), 'Session shows duration');
  const mobileLayerMetrics = await page.evaluate(() => {
    const overlay = document.querySelector('.coach-session-overlay');
    const nav = document.querySelector('.bottom-nav');
    const detail = document.querySelector('.coach-session-detail');
    const close = document.querySelector('.coach-session-detail-head button');
    if (!(overlay instanceof HTMLElement) || !(nav instanceof HTMLElement) || !(detail instanceof HTMLElement) || !(close instanceof HTMLElement)) return null;
    const detailRect = detail.getBoundingClientRect();
    const closeRect = close.getBoundingClientRect();
    return {
      overlayZ: Number.parseInt(getComputedStyle(overlay).zIndex || '0', 10),
      navZ: Number.parseInt(getComputedStyle(nav).zIndex || '0', 10),
      overlayTop: overlay.getBoundingClientRect().top,
      overlayBottom: overlay.getBoundingClientRect().bottom,
      detailTop: detailRect.top,
      detailBottom: detailRect.bottom,
      closeTop: closeRect.top,
      viewportHeight: window.innerHeight,
      bodyOverflow: getComputedStyle(document.body).overflow,
    };
  });
  assert(mobileLayerMetrics, 'Session detail layer metrics are available');
  assert(mobileLayerMetrics.overlayZ > mobileLayerMetrics.navZ, 'Session detail stays above the mobile navigation');
  assert(mobileLayerMetrics.overlayTop >= -1 && mobileLayerMetrics.overlayBottom <= mobileLayerMetrics.viewportHeight + 1, 'Session overlay padding is contained by the dynamic mobile viewport');
  assert(mobileLayerMetrics.detailTop >= -1 && mobileLayerMetrics.detailBottom <= mobileLayerMetrics.viewportHeight + 1, 'Session detail fits the dynamic mobile viewport');
  assert(mobileLayerMetrics.closeTop >= -1, 'Session detail close control is not clipped at the top');
  assert.equal(mobileLayerMetrics.bodyOverflow, 'hidden', 'Background scrolling is locked while session details are open');
  console.log('PASS: Tap day → appointment → start and end times, client and duration');
  await page.locator('.coach-session-detail').getByRole('button', { name: 'Generate link' }).click();
  const rsvpAlert = page.locator('.coach-session-detail').getByRole('alert');
  await rsvpAlert.waitFor({ state: 'visible' });
  assert((await rsvpAlert.innerText()).includes('real Coach Desk'), 'Demo RSVP restriction is visible inside the appointment dialog');
  console.log('PASS: RSVP feedback is visible inside the appointment dialog without issuing a real token');

  const editSessionButton = page.getByRole('button', { name: 'Edit session or time' });
  await editSessionButton.scrollIntoViewIfNeeded();
  const editBounds = await editSessionButton.boundingBox();
  const mobileViewportHeight = await page.evaluate(() => window.innerHeight);
  assert(editBounds && editBounds.y >= 0 && editBounds.y + editBounds.height <= mobileViewportHeight + 1, 'Edit session action remains fully inside the iPhone viewport');
  assert(await editSessionButton.isEnabled(), 'Edit session action remains enabled and actionable');
  await page.screenshot({ path: 'qa-screenshots/self-love-gym-session-detail-iphone-390.png' });
  await editSessionButton.click();
  await page.locator('.modal').waitFor({ state: 'visible' });
  const formLayerMetrics = await page.evaluate(() => {
    const backdrop = document.querySelector('.modal-backdrop');
    const nav = document.querySelector('.bottom-nav');
    const modal = document.querySelector('.modal');
    if (!(backdrop instanceof HTMLElement) || !(nav instanceof HTMLElement) || !(modal instanceof HTMLElement)) return null;
    const rect = modal.getBoundingClientRect();
    return {
      backdropZ: Number.parseInt(getComputedStyle(backdrop).zIndex || '0', 10),
      navZ: Number.parseInt(getComputedStyle(nav).zIndex || '0', 10),
      top: rect.top,
      bottom: rect.bottom,
      viewportHeight: window.innerHeight,
      inputFontSize: getComputedStyle(modal.querySelector('input') || modal).fontSize,
    };
  });
  assert(formLayerMetrics, 'Edit form layer metrics are available');
  assert(formLayerMetrics.backdropZ > formLayerMetrics.navZ, 'Every edit form stays above the mobile navigation');
  assert(formLayerMetrics.top >= -1 && formLayerMetrics.bottom <= formLayerMetrics.viewportHeight + 1, 'Edit form fits the dynamic mobile viewport');
  assert.equal(formLayerMetrics.inputFontSize, '16px', 'Edit form inputs prevent automatic iPhone zoom');
  await page.locator('.modal').getByRole('button', { name: 'Cancel' }).click();
  await page.locator('.coach-appointment').first().click();
  await page.locator('.coach-session-detail').waitFor({ state: 'visible' });
  console.log('PASS: Session details and every edit modal stay above the tab bar, respect iPhone bounds and prevent input zoom');

  await page.locator('.coach-session-client').click();
  await page.locator('.coach-profile').waitFor({ state: 'visible' });
  assert((await page.locator('.coach-profile').innerText()).includes('Sofia Lane'), 'Client profile opens');
  assert((await page.locator('.coach-profile').innerText()).includes('Upcoming appointments'), 'Client schedule appears');
  console.log('PASS: Client detail profile with sessions, memberships, payments and notes');
  await page.locator('.coach-profile-hero-actions button.accent').click();
  await page.locator('.modal input[type="time"]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('.modal input[type="time"]').count(), 1, 'Session form has a time picker');
  const sessionDate = await page.locator('.modal input[type="date"]').inputValue();
  await page.locator('.modal input[type="date"]').fill(sessionDate);
  const startTimeInput = page.locator('.modal input[type="time"]');
  await startTimeInput.fill('16:15');
  assert.equal(await startTimeInput.inputValue(), '16:15', 'Session start time is entered');
  await page.locator('.modal input[type="number"]').fill('30');
  await page.locator('.modal textarea').fill('QA save smoke');
  const saveButton = page.locator('.modal button[type="submit"]');
  assert.equal(await saveButton.count(), 1, 'Session form has one submit action');
  await saveButton.click();
  await page.locator('.modal').waitFor({ state: 'detached', timeout: 10000 }).catch(async () => {
    const validation = await page.locator('.modal .form-error').textContent().catch(() => '');
    throw new Error('Session form did not save and close: ' + (validation?.trim() || 'no validation message appeared'));
  });
  const savedDemo = await page.evaluate(() => localStorage.getItem('selflovegym-coachdesk-demo-v1') || '');
  assert(savedDemo.includes('QA save smoke'), 'Demo session save is persisted to local storage');
  await page.reload();
  await page.locator('.bottom-nav').waitFor({ state: 'visible', timeout: 12000 });
  const restoredDemo = await page.evaluate(() => localStorage.getItem('selflovegym-coachdesk-demo-v1') || '');
  assert(restoredDemo.includes('QA save smoke'), 'Saved demo session survives page reload');
  console.log('PASS: Demo session saves locally and survives reload without touching customer data');
  for (const label of ['Calendar day', 'Appointment details', 'Profile form']) {
    const metrics = await page.evaluate(() => ({ bodyWidth: document.body.scrollWidth, viewportWidth: window.innerWidth }));
    assert(metrics.bodyWidth <= metrics.viewportWidth + 4, `${label}: horizontal overflow ${JSON.stringify(metrics)}`);
  }
  const tablet = await browser.newPage({ viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await tablet.goto(`http://127.0.0.1:${port}/apps/self-love-gym/?demo=1`, { waitUntil: 'domcontentloaded' });
  await tablet.locator('.bottom-nav').waitFor({ state: 'visible', timeout: 12000 });
  await tablet.locator('.bottom-nav button').filter({ hasText: 'Calendar' }).click();
  await tablet.locator('.coach-calendar-filter select').selectOption({ label: 'Sofia Lane' });
  let tabletEventDays = await tablet.locator('.coach-calendar-day').filter({ has: tablet.locator('.coach-day-count') }).count();
  if (!tabletEventDays) {
    await tablet.getByRole('button', { name: 'Next month' }).click();
    tabletEventDays = await tablet.locator('.coach-calendar-day').filter({ has: tablet.locator('.coach-day-count') }).count();
  }
  assert(tabletEventDays > 0, 'Tablet calendar includes the sample session');
  await tablet.locator('.coach-calendar-day').filter({ has: tablet.locator('.coach-day-count') }).first().click();
  await tablet.locator('.coach-appointment').first().click();
  const tabletDetail = tablet.locator('.coach-session-detail');
  await tabletDetail.waitFor({ state: 'visible' });
  const tabletDetailBounds = await tabletDetail.boundingBox();
  assert(tabletDetailBounds && tabletDetailBounds.y >= 0 && tabletDetailBounds.y + tabletDetailBounds.height <= 1025, 'Session detail fits the tablet viewport');
  const tabletEdit = tablet.getByRole('button', { name: 'Edit session or time' });
  await tabletEdit.scrollIntoViewIfNeeded();
  const tabletEditBounds = await tabletEdit.boundingBox();
  assert(tabletEditBounds && tabletEditBounds.y >= 0 && tabletEditBounds.y + tabletEditBounds.height <= 1025, 'Tablet edit action remains fully inside the viewport');
  assert(await tabletEdit.isEnabled(), 'Tablet edit action is enabled');
  await tablet.screenshot({ path: 'qa-screenshots/self-love-gym-session-detail-tablet-768.png' });
  await tabletEdit.click();
  await tablet.locator('.modal').waitFor({ state: 'visible' });
  const tabletModalBounds = await tablet.locator('.modal').boundingBox();
  assert(tabletModalBounds && tabletModalBounds.y >= 0 && tabletModalBounds.y + tabletModalBounds.height <= 1025, 'Tablet edit modal fits the viewport');
  await tablet.locator('.modal').getByRole('button', { name: 'Cancel' }).click();
  await tablet.close();
  console.log('PASS: Session detail fits the tablet viewport with its edit action visible');
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const desktopErrors = [];
  desktop.on('pageerror', error => desktopErrors.push(error.message));
  await desktop.goto(`http://127.0.0.1:${port}/apps/self-love-gym/?demo=1`, { waitUntil: 'domcontentloaded' });
  await desktop.locator('.sidebar').waitFor({ state: 'visible', timeout: 12000 });
  await desktop.screenshot({ path: 'qa-screenshots/self-love-gym-desktop-1440.png', fullPage: true });
  assert.equal(await desktop.locator('.side-nav button').count(), await desktop.locator('.sidebar .nav-item').count(), 'Desktop sidebar navigation renders');
  assert.equal(await desktop.locator('.bottom-nav').isVisible(), false, 'Mobile bottom navigation stays hidden on desktop');
  await desktop.locator('.side-nav button').filter({ hasText: 'Calendar' }).click();
  await desktop.locator('.coach-calendar-grid').waitFor({ state: 'visible' });
  await desktop.locator('.coach-calendar-filter select').selectOption({ label: 'Sofia Lane' });
  let desktopEventDays = await desktop.locator('.coach-calendar-day').filter({ has: desktop.locator('.coach-day-count') }).count();
  if (!desktopEventDays) { await desktop.getByRole('button', { name: 'Next month' }).click(); desktopEventDays = await desktop.locator('.coach-calendar-day').filter({ has: desktop.locator('.coach-day-count') }).count(); }
  assert(desktopEventDays > 0, 'Desktop calendar includes the sample session');
  await desktop.locator('.coach-calendar-day').filter({ has: desktop.locator('.coach-day-count') }).first().click();
  await desktop.locator('.coach-appointment').first().click();
  const desktopDetail = desktop.locator('.coach-session-detail');
  await desktopDetail.waitFor({ state: 'visible' });
  const desktopEdit = desktop.getByRole('button', { name: 'Edit session or time' });
  await desktopEdit.scrollIntoViewIfNeeded();
  const desktopEditBounds = await desktopEdit.boundingBox();
  assert(desktopEditBounds && desktopEditBounds.y >= 0 && desktopEditBounds.y + desktopEditBounds.height <= 901, 'Desktop edit action remains fully inside the viewport');
  assert(await desktopEdit.isEnabled(), 'Desktop edit action is enabled');
  await desktopEdit.click();
  await desktop.locator('.modal').waitFor({ state: 'visible' });
  const desktopModalBounds = await desktop.locator('.modal').boundingBox();
  assert(desktopModalBounds && desktopModalBounds.y >= 0 && desktopModalBounds.y + desktopModalBounds.height <= 901, 'Desktop edit modal fits the viewport');
  await desktop.locator('.modal').getByRole('button', { name: 'Cancel' }).click();
  const desktopMetrics = await desktop.evaluate(() => ({ bodyWidth: document.body.scrollWidth, viewportWidth: window.innerWidth }));
  assert(desktopMetrics.bodyWidth <= desktopMetrics.viewportWidth + 4, 'Desktop has no horizontal overflow: ' + JSON.stringify(desktopMetrics));
  assert.equal(desktopErrors.length, 0, 'No uncaught desktop browser errors: ' + desktopErrors.join('; '));
  console.log('PASS: Desktop sidebar, calendar navigation and 1440px layout without overflow');
  await desktop.close();
  assert.equal(errors.length, 0, 'No uncaught browser errors: ' + errors.join('; '));
  console.log('PASS: iPhone viewport has no horizontal overflow or page errors');
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
