/** The smallest real pictures, for tests: a name is not enough to be stored as one. */
export const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z/C/HgAGgwJ/lK3Q6QAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);
