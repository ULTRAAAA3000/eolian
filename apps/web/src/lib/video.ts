/**
 * The product film. The files are static (public/media), but the player asks for the video at
 * `src`: Workers static assets answer a Range request with the whole file, and Safari and iOS
 * will not play a video that way. pages/watch/eolian.mp4.ts cuts the asked part out.
 */
export const FILM = {
  src: '/watch/eolian.mp4',
  file: '/media/eolian.mp4',
  // Said here because the assets binding answers without Content-Length (test/film.test.ts).
  bytes: 21_282_811,
  poster: '/media/eolian-poster.jpg',
  captions: '/media/eolian.en.vtt',
  width: 1920,
  height: 1080,
} as const;

export const FILM_LD = {
  '@context': 'https://schema.org',
  '@type': 'VideoObject',
  name: 'Eolian: a website with no admin panel',
  description:
    'Two minutes with a made-up pottery studio: build a site by asking your AI agent, approve it, edit it by touch, set rules, take bookings and go back to any version.',
  thumbnailUrl: 'https://eolian.app/media/eolian-poster.jpg',
  contentUrl: 'https://eolian.app/watch/eolian.mp4',
  uploadDate: '2026-12-24T00:00:00Z',
  duration: 'PT2M',
  inLanguage: 'en',
};
