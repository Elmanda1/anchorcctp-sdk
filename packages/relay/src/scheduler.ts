import type { Scheduler } from './types.js';

/** Default scheduler: an unref'd `setTimeout`, so a pending retry or poll never keeps the process alive. */
export const defaultScheduler: Scheduler = {
  setTimeout(fn, ms) {
    const handle = setTimeout(fn, ms);
    handle.unref();
    return () => {
      clearTimeout(handle);
    };
  },
};
