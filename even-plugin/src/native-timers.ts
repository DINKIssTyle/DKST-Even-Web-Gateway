export const nativeTimers = {
  setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
  clearTimeout: (id?: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
  setInterval: (...args: Parameters<typeof setInterval>) => globalThis.setInterval(...args),
  clearInterval: (id?: ReturnType<typeof setInterval>) => globalThis.clearInterval(id),
};
