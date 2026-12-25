(() => {
  const form = document.querySelector('.request form');
  const {ritual,detail} = form.elements;
  const button = form.querySelector('button');
  const status = form.nextElementSibling;
  form.addEventListener('input', () => ritual.setCustomValidity(''));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    if (!ritual.value.trim() && !detail.value.trim()) {
      ritual.setCustomValidity('Tell us a little something in either box.');
      ritual.reportValidity();
      return;
    }
    const error = form.querySelector('[role=alert]');
    error.textContent = '';
    button.disabled = true;
    button.textContent = 'Sending…';
    try {
      const response = await fetch(form.action, {
        method:'POST', body:new URLSearchParams(new FormData(form)),
        headers:{Accept:'application/json'}, redirect:'error', signal:AbortSignal.timeout(12000)
      });
      const result = await response.json();
      if (response.ok && result.accepted === true) {
        form.reset();
        form.hidden = true;
        form.parentElement.querySelector('summary').textContent = 'Request received';
        status.textContent = result.message;
        status.focus();
      } else error.textContent = result.message || 'Please try again later.';
    } catch {
      error.textContent = 'We couldn’t confirm that. Your answers are still here. Please try again.';
    } finally {
      button.disabled = false;
      button.textContent = 'Send our request';
    }
  });
})();
