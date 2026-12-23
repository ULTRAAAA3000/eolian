// What every video shares: helpers, the logo and the ending.
export const logo =
  '<path fill="#1b2433" d="M6 24C8 12 26 7 58 5C52 15 36 21 16 24C11 25 8 25 6 24Z"/><path fill="#00a6ff" d="M6 25C14 17 30 14 46 13C52 11 56 8 58 5C56 18 42 25 26 26C14 27 9 28 6 25Z"/><path fill="#1b2433" d="M14 31H42C30 36 22 38 16 44C12 48 14 54 20 58C10 55 6 46 10 40C12 36 14 33 14 31Z"/><path fill="#00a6ff" d="M42 31L38 41C30 41 22 44 20 50C20 54 22 57 24 58C16 54 14 46 22 40C28 35 36 32 42 31Z"/><path fill="#1b2433" d="M60 44C58 54 46 61 32 61C28 61 24 60 20 58C36 58 52 54 60 44Z"/><path fill="#00a6ff" d="M60 44C52 52 40 54 28 54C24 54 22 52 22 50C34 52 50 50 60 44Z"/>';
export const end = {
  line: 'Websites without<br>an admin panel.',
  url: 'eolian.app',
  small: 'Free open beta',
};
/** A camera keyframe: aim at (fx, fy) of the screen with zoom z. */
export const camera =
  (w, h) =>
  (t, o = {}) => ({ t, fx: w / 2, fy: h / 2, z: 1, dy: 0, ...o });
export const finger = (t, x, y, o = 1) => ({ t, x, y, o });
