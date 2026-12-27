// Keep the focused field (and the options around it) visible above the
// on-screen keypad. Android WebView / mobile browsers often overlay the
// keypad without resizing the layout viewport, hiding whatever is at the
// bottom of a form or modal. On focus and on visualViewport resize we
// scroll the active field into the visible area above the keypad.
export function installKeyboardSafeScroll(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if ((window as any).__bafKeyboardSafeScroll) return;
  (window as any).__bafKeyboardSafeScroll = true;

  const isField = (el: EventTarget | null): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false;
    const tag = el.tagName;
    return (
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      el.isContentEditable ||
      (tag === 'INPUT' &&
        !['checkbox', 'radio', 'button', 'submit', 'file', 'range', 'color'].includes(
          (el as HTMLInputElement).type
        ))
    );
  };

  const visibleHeight = () =>
    window.visualViewport ? window.visualViewport.height : window.innerHeight;

  const scrollFieldIntoView = (el: HTMLElement) => {
    try {
      const rect = el.getBoundingClientRect();
      const vh = visibleHeight();
      // Already comfortably above the keypad: leave the page alone.
      if (rect.top >= 0 && rect.bottom <= vh - 24) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      // scrollIntoView inside nested scroll containers can undershoot when
      // the keypad overlays instead of resizing; nudge once more.
      window.setTimeout(() => {
        const r2 = el.getBoundingClientRect();
        const vh2 = visibleHeight();
        if (r2.bottom > vh2 - 16) {
          window.scrollBy({ top: r2.bottom - (vh2 - 96), behavior: 'smooth' });
        }
      }, 350);
    } catch {
      /* ignore */
    }
  };

  let timers: number[] = [];
  const schedule = (el: HTMLElement) => {
    timers.forEach((t) => window.clearTimeout(t));
    // Keypad animation takes a moment; check a few times as it settles.
    timers = [120, 350, 650].map((ms) =>
      window.setTimeout(() => {
        if (document.activeElement === el) scrollFieldIntoView(el);
      }, ms)
    );
  };

  document.addEventListener(
    'focusin',
    (e) => {
      if (isField(e.target)) schedule(e.target as HTMLElement);
    },
    true
  );

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => {
      const el = document.activeElement;
      if (isField(el)) schedule(el as HTMLElement);
    });
  }
}
