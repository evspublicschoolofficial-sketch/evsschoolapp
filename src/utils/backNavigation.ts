export const EVS_CLOSE_OVERLAY_EVENT = 'evs:close-active-overlay';

/**
 * Dispatches a cancelable custom event asking the topmost active child-component
 * modal or overlay to close itself. Returns true if an overlay intercepted and closed.
 */
export function dispatchCloseActiveOverlay(): boolean {
  if (typeof window === 'undefined') return false;
  const evt = new CustomEvent(EVS_CLOSE_OVERLAY_EVENT, { cancelable: true });
  window.dispatchEvent(evt);
  return evt.defaultPrevented;
}
