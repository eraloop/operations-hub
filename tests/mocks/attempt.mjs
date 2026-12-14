// lib/attempt.ts imports next/navigation, which Node cannot load outside Next: the components under test only need this.
export const attempt = (action) => action
