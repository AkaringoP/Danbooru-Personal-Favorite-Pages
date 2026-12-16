/**
 * A double tap on the site's logo opens the panel on a phone (v2.7.0); a
 * single tap goes home after DOUBLE_TAP_MS, and anything else is left to
 * the link. The logo follows danbooru/danbooru 70794d9
 * navbar_component.html.erb (`a#app-logo`).
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {
  SITE, danbooruBody, loadScript, pageReady, seededDatabase, settle, waitFor,
} from './harness.mjs';

const opened = [];
after(async () => {
  await settle(20);
  for (const pfp of opened) pfp.close();
});

async function open({phone = true, loggedIn = true, indexedDB} = {}) {
  indexedDB ??= await seededDatabase([
    {url: '/posts?tags=touhou', title: 'Touhou'},
  ]);
  const pfp = loadScript({
    url: `${SITE}/posts`, indexedDB, phone,
    body: danbooruBody('<p>posts</p>', {loggedIn}),
    ...(loggedIn ? {} : {userId: null}),
  });
  opened.push(pfp);
  await pageReady(pfp);
  return pfp;
}

/** A finger's tap on the logo: its pointerdown, then its click. */
function tap(pfp, detail = 1, init = {}) {
  const logo = pfp.$('#app-logo');
  const down = new pfp.window.MouseEvent('pointerdown', {bubbles: true});
  Object.defineProperty(down, 'pointerType', {value: 'touch'});
  logo.dispatchEvent(down);
  const click = new pfp.window.MouseEvent('click',
      {bubbles: true, cancelable: true, detail, ...init});
  logo.dispatchEvent(click);
  return click;
}

const DOUBLE_TAP_MS = 300;

test('a double tap on the logo opens the drawer and goes nowhere',
    async () => {
      const pfp = await open();
      assert.equal(tap(pfp).defaultPrevented, true);
      assert.ok(!pfp.$('.pfp-popover'), 'the first tap waits');
      tap(pfp, 2);
      assert.ok(pfp.$('.pfp-popover.pfp-drawer'));
      // A tap leaves the filter unfocused: no on-screen keyboard.
      assert.notEqual(pfp.document.activeElement,
          pfp.$('.pfp-popover-filter'));
      await settle(DOUBLE_TAP_MS + 100);
      assert.deepEqual(pfp.navigations, []);
    });

test('a single tap on the logo goes home once no second tap came',
    async () => {
      const pfp = await open();
      tap(pfp);
      await settle(DOUBLE_TAP_MS - 150);
      assert.deepEqual(pfp.navigations, [], 'still waiting');
      await waitFor(() => pfp.navigations.length === 1);
      assert.deepEqual(pfp.navigations, [{method: 'assign', url: `${SITE}/`}]);
      assert.ok(!pfp.$('.pfp-popover'));
    });

test('the logo is left to itself on a PC and for other clicks',
    async () => {
      const pc = await open({phone: false});
      assert.equal(tap(pc).defaultPrevented, false, 'the PC layout');
      const pfp = await open();
      assert.equal(tap(pfp, 0).defaultPrevented, false, 'the keyboard');
      assert.equal(tap(pfp, 1, {ctrlKey: true}).defaultPrevented, false,
          'a new tab');
      assert.equal(tap(pfp, 1, {button: 1}).defaultPrevented, false,
          'the middle button');
      await settle(DOUBLE_TAP_MS + 100);
      assert.deepEqual(pfp.navigations, []);
      assert.ok(!pfp.$('.pfp-popover'));
      assert.equal(pfp.$('#app-logo').classList.contains('pfp-logo'), true);
    });

test('a logged-out visitor\'s logo is left as it is', async () => {
  const pfp = await open({loggedIn: false});
  assert.equal(tap(pfp).defaultPrevented, false);
  assert.equal(pfp.$('#app-logo').classList.contains('pfp-logo'), false);
});

test('the drawer\'s footer turns the double tap off and on', async () => {
  const indexedDB = await seededDatabase([
    {url: '/posts?tags=touhou', title: 'Touhou'},
  ]);
  const pfp = await open({indexedDB});
  tap(pfp);
  tap(pfp, 2);
  const box = pfp.$('.pfp-drawer .pfp-popover-logo input');
  assert.ok(box, 'a checkbox between Close and Manage');
  assert.equal(box.closest('label').textContent.replace(/\s+/g, ' '),
      'Logo double tap opens this panel', 'a name and what it does');
  assert.ok(pfp.$('.pfp-popover-logo .pfp-popover-logo-note'),
      'the second line is its own, smaller one');
  assert.equal(box.checked, true, 'on at first');
  assert.equal(box.closest('label').nextElementSibling,
      pfp.$('.pfp-popover-manage'));
  box.click();
  await waitFor(async () =>
    (await pfp.probe('getSettings')()).logoPanel === false);
  pfp.$('.pfp-popover-close').click();
  await waitFor(() => !pfp.$('.pfp-popover'));
  // Off: the logo is a plain link again, with no wait.
  assert.equal(tap(pfp).defaultPrevented, false);
  await settle(DOUBLE_TAP_MS + 100);
  assert.deepEqual(pfp.navigations, []);

  // Another page of the browser reads it off, and the box shows it.
  const next = await open({indexedDB});
  assert.equal(tap(next).defaultPrevented, false);
  next.$('#main-menu .pfp-nav-panel').click();
  assert.equal(next.$('.pfp-popover-logo input').checked, false);
});

test('the PC panel has no logo switch', async () => {
  const pfp = await open({phone: false});
  pfp.$('#main-menu .pfp-nav-panel').click();
  assert.ok(pfp.$('.pfp-popover'));
  assert.equal(pfp.$('.pfp-popover-logo'), null);
});
