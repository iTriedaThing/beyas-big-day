import test from 'node:test';
import assert from 'node:assert/strict';
import {setupPageKeyboard} from '../docs/keyboard.js';

test('page fields are revealed on keyboard changes without taking over pinch zoom or dialog scrolling', t => {
  const viewport = Object.assign(new EventTarget(), {scale: 1, height: 780, offsetTop: 0});
  let frame;
  const inset = new Map();
  const field = {
    matches: () => true,
    closest: () => null,
    getBoundingClientRect: () => ({top: 510, bottom: 555})
  };
  const doc = Object.assign(new EventTarget(), {
    activeElement: field,
    documentElement: {clientHeight: 780, style: {
      setProperty: (name, value) => inset.set(name, value),
      removeProperty: name => inset.delete(name)
    }}
  });
  const win = {
    visualViewport: viewport,
    matchMedia: () => ({matches: true}),
    requestAnimationFrame(callback) { frame = callback; return 1; },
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
    frame();
  }

  setupPageKeyboard();
  resize(730);
  assert.equal(win.scrollBy.mock.callCount(), 0, 'browser toolbar movement is ignored');
  resize(370, 45);
  assert.deepEqual(win.scrollBy.mock.calls[0].arguments, [{top: 148, behavior: 'instant'}]);
  assert.equal(inset.get('--page-keyboard-inset'), '410px');

  resize(300, 45, 1.5);
  assert.equal(win.scrollBy.mock.callCount(), 1);
  resize(440, 45);
  assert.equal(win.scrollBy.mock.callCount(), 1, 'a growing viewport does not scroll the page');
  resize(780);
  assert.equal(inset.size, 0, 'closing the keyboard removes the extra scroll space');
  resize(370, 45);
  assert.equal(win.scrollBy.mock.callCount(), 2, 'reopening works with the same focused input');

  doc.activeElement = {...field, getBoundingClientRect: () => ({top: 20, bottom: 65})};
  doc.dispatchEvent(new Event('focusin'));
  frame();
  assert.deepEqual(win.scrollBy.mock.calls[2].arguments, [{top: -33, behavior: 'instant'}]);

  doc.activeElement = {...field, closest: () => ({open: true})};
  doc.dispatchEvent(new Event('focusin'));
  frame();
  assert.equal(inset.size, 0);
  assert.equal(win.scrollBy.mock.callCount(), 3);
});
