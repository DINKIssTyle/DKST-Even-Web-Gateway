/** Keep app controls from triggering browser selection or zoom; preserve form editing and scrolling. */
export function installInteractionGuards() {
  const editable = (target: EventTarget | null) =>
    target instanceof Element && !!target.closest('input, textarea, [contenteditable="true"]');
  document.addEventListener('selectstart', (event) => {
    if (!editable(event.target)) event.preventDefault();
  });
  document.addEventListener('contextmenu', (event) => {
    if (!editable(event.target)) event.preventDefault();
  });
  document.addEventListener('dblclick', (event) => {
    if (!editable(event.target)) event.preventDefault();
  });
  for (const name of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(name, (event) => event.preventDefault(), { passive: false });
  }
  const blockPinch = (event: TouchEvent) => {
    if (event.touches.length > 1) event.preventDefault();
  };
  document.addEventListener('touchstart', blockPinch, { passive: false });
  document.addEventListener('touchmove', blockPinch, { passive: false });
  document.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    },
    { passive: false },
  );
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && ['+', '-', '=', '0'].includes(event.key)) event.preventDefault();
  });
}
