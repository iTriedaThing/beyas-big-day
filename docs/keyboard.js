const keyboardField = 'textarea, input:is([type=text], [type=search], [type=email], [type=password], [type=url], [type=tel], [type=number], :not([type]))';
const viewportSettleMs = 150;

export function setupPageKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport || !window.matchMedia('(pointer: coarse)').matches) return;

  const root = document.documentElement;
  // iOS can overlay the field navigation toolbar above the keyboard itself.
  const bottomClearance = window.CSS?.supports('-webkit-touch-callout', 'none') ? 60 : 8;
  let settleTimer;
  let keyboardInset = 0;
  let revealedField;
  let userScrolling = false;

  function update() {
    settleTimer = undefined;
    if (Math.abs(viewport.scale - 1) > 0.01) return;

    const field = document.activeElement;
    // Browser chrome can move a little without a keyboard opening.
    const missingHeight = root.clientHeight - viewport.height;
    const inset = missingHeight > 80 && field?.matches(keyboardField) &&
      !field.readOnly && !field.closest('dialog') ? missingHeight : 0;
    if (inset !== keyboardInset) {
      if (inset) root.style.setProperty('--page-keyboard-inset', `${inset}px`);
      else root.style.removeProperty('--page-keyboard-inset');
      root.classList.toggle('page-keyboard-open', inset > 0);
      keyboardInset = inset;
    }
    if (!inset) {
      revealedField = undefined;
      userScrolling = false;
      return;
    }
    if (userScrolling || field === revealedField) return;
    revealedField = field;

    const bounds = field.getBoundingClientRect();
    const top = viewport.offsetTop + 8;
    const bottom = viewport.offsetTop + viewport.height - bottomClearance;
    if (bottom <= top) return;
    // Move only as far as needed. The browser retains focus and handles the caret within the field.
    const fieldBottom = Math.min(bounds.bottom, bounds.top + bottom - top);
    const delta = bounds.top < top ? bounds.top - top : Math.max(0, fieldBottom - bottom);
    if (delta) window.scrollBy({top: delta, behavior: 'instant'});
  }

  function scheduleUpdate() {
    // Wait for WebKit's own focus panning and keyboard animation before scrolling once.
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(update, viewportSettleMs);
  }

  document.addEventListener('focusin', () => {
    userScrolling = false;
    revealedField = undefined;
    scheduleUpdate();
  });
  document.addEventListener('focusout', scheduleUpdate);
  document.addEventListener('touchmove', () => { userScrolling = true; }, {passive: true});
  viewport.addEventListener('resize', scheduleUpdate);
  viewport.addEventListener('scroll', () => {
    if (settleTimer !== undefined) scheduleUpdate();
  });
}
