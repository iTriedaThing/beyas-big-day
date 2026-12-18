import test from 'node:test';
import assert from 'node:assert/strict';
import {setupPageKeyboard} from '../docs/keyboard.js';

test('page fields are revealed once after the keyboard settles and touch scrolling stays in control', t => {
  const viewport = Object.assign(new EventTarget(), {scale: 1, height: 780, offsetTop: 0});
  const timers = new Map();
  let timerId = 0;
  const inset = new Map();
  const toggleClass = t.mock.fn();
  const field = {
    matches: () => true,
    closest: () => null,
    getBoundingClientRect: () => ({top: 510, bottom: 555})
  };
  const doc = Object.assign(new EventTarget(), {
    activeElement: field,
    documentElement: {clientHeight: 780, classList: {toggle: toggleClass}, style: {
      setProperty: (name, value) => inset.set(name, value),
      removeProperty: name => inset.delete(name)
    }}
  });
  const win = {
    visualViewport: viewport,
    CSS: {supports: () => true},
    matchMedia: () => ({matches: true}),
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    scrollBy: t.mock.fn()
  };
  for (const [name, value] of Object.entries({window: win, document: doc})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true});
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }

  function resize(height, offsetTop = 0, scale = 1) {
    Object.assign(viewport, {height, offsetTop, scale});
    viewport.dispatchEvent(new Event('resize'));
  }
  function settle() {
    assert.equal(timers.size, 1);
    const [[id, callback]] = timers;
    timers.delete(id);
    callback();
  }

  setupPageKeyboard();
  resize(730);
  settle();
  assert.equal(win.scrollBy.mock.callCount(), 0, 'browser toolbar movement is ignored');
  resize(450, 300);
  resize(370, 45);
  viewport.dispatchEvent(new Event('scroll'));
  assert.equal(win.scrollBy.mock.callCount(), 0, 'do not scroll during native focus panning');
  settle();
  assert.deepEqual(win.scrollBy.mock.calls[0].arguments, [{top: 200, behavior: 'instant'}]);
  assert.equal(inset.get('--page-keyboard-inset'), '410px');
  assert.deepEqual(toggleClass.mock.calls[0].arguments, ['page-keyboard-open', true]);

  resize(300, 45, 1.5);
  settle();
  assert.equal(win.scrollBy.mock.callCount(), 1);
  resize(350, 45);
  settle();
  assert.equal(win.scrollBy.mock.callCount(), 1, 'another resize cannot pull back to the same field');

  doc.activeElement = {...field, getBoundingClientRect: () => ({top: 20, bottom: 65})};
  doc.dispatchEvent(new Event('focusin'));
  doc.dispatchEvent(new Event('touchmove'));
  settle();
  assert.equal(win.scrollBy.mock.callCount(), 1, 'a swipe cancels a pending scroll correction');

  resize(780);
  settle();
  assert.equal(inset.size, 0, 'closing the keyboard removes the extra scroll space');
  resize(370, 45);
  settle();
  assert.deepEqual(win.scrollBy.mock.calls[1].arguments, [{top: -33, behavior: 'instant'}], 'reopening works with the same focused input');

  doc.activeElement = {...field, closest: () => ({open: true})};
  doc.dispatchEvent(new Event('focusin'));
  settle();
  assert.equal(inset.size, 0);
  assert.equal(win.scrollBy.mock.callCount(), 2);
});
