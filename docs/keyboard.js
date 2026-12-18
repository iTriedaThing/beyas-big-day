const keyboardField = 'textarea, input:is([type=text], [type=search], [type=email], [type=password], [type=url], [type=tel], [type=number], :not([type]))';

export function setupPageKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport || !window.matchMedia('(pointer: coarse)').matches) return;

  const root = document.documentElement;
  let frame;
  let keyboardInset = 0;
  let lastField;

  function update() {
    frame = undefined;
    if (Math.abs(viewport.scale - 1) > 0.01) return;

    const field = document.activeElement;
    // Browser chrome can move a little without a keyboard opening.
    const missingHeight = root.clientHeight - viewport.height;
    const inset = missingHeight > 80 && field?.matches(keyboardField) &&
      !field.readOnly && !field.closest('dialog') ? missingHeight : 0;
    if (inset !== keyboardInset) {
      if (inset) root.style.setProperty('--page-keyboard-inset', `${inset}px`);
      else root.style.removeProperty('--page-keyboard-inset');
    }
    const shouldReveal = inset && (inset > keyboardInset || field !== lastField);
    keyboardInset = inset;
    lastField = field;
    if (!shouldReveal) return;

    const bounds = field.getBoundingClientRect();
    const top = viewport.offsetTop + 8;
    const bottom = viewport.offsetTop + viewport.height - 8;
    // Move only as far as needed. The browser retains focus and handles the caret within the field.
    const fieldBottom = Math.min(bounds.bottom, bounds.top + bottom - top);
    const delta = bounds.top < top ? bounds.top - top : Math.max(0, fieldBottom - bottom);
    if (delta) window.scrollBy({top: delta, behavior: 'instant'});
  }

  function scheduleUpdate() {
    if (frame === undefined) frame = window.requestAnimationFrame(update);
  }

  document.addEventListener('focusin', scheduleUpdate);
  document.addEventListener('focusout', scheduleUpdate);
  viewport.addEventListener('resize', scheduleUpdate);
}
