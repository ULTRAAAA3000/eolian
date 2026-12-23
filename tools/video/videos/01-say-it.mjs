// Scenes use seconds of the whole video. camera: screen point (fx, fy) in CSS px of a 390x780 phone, zoom z.
import { logo, end, camera, finger } from './common.mjs';

const typing = (from, step, prefix, n) =>
  Array.from({ length: n }, (_, i) => ({
    t: from + i * step,
    img: `${prefix}-${String(i + 1).padStart(2, '0')}`,
  }));
const cam = camera(390, 780);

export default {
  length: 34.5,
  logo,
  end,
  scenes: [
    {
      // hook
      from: 0,
      night: true,
      titles: [
        { t: 0, text: 'AI built your website.' },
        { t: 1.9, text: 'Now try <i>changing</i> it.' },
      ],
      screens: [{ t: 0, img: 'live-before' }],
      camera: [cam(0, { z: 0.92, dy: 40 }), cam(3.8, { z: 0.99, dy: 50 })],
    },
    {
      // ask
      from: 3.6,
      titles: [{ t: 3.8, text: 'Just <i>say</i><br>what you want.' }],
      screens: [{ t: 0, img: 'site' }, ...typing(5.1, 0.085, 'type', 25)],
      camera: [
        cam(3.6),
        cam(4.4),
        cam(5.2, { fx: 160, fy: 655, z: 1.5 }),
        cam(7.4, { fx: 190, fy: 655, z: 1.55 }),
        cam(8.2, { fy: 560, z: 1.2 }),
      ],
      fingers: [
        finger(4.4, 250, 760, 0),
        finger(5.0, 150, 673),
        finger(5.4, 250, 725, 0),
        finger(7.2, 250, 725, 0),
        finger(7.7, 335, 673),
        finger(8.4, 335, 673),
      ],
      taps: [5.0, 7.75],
    },
    {
      // the agent waits
      from: 8.5,
      titles: [{ t: 8.7, text: 'Your agent makes<br>a <i>draft</i>.' }],
      screens: [{ t: 0, img: 'waiting' }],
      camera: [
        cam(8.5),
        cam(9.3),
        cam(10.1, { fy: 200, z: 1.4, dy: -170 }),
        cam(11.6, { fy: 200, z: 1.45, dy: -170 }),
      ],
      fingers: [finger(10.0, 320, 300, 0), finger(10.7, 195, 145), finger(11.6, 195, 145)],
      taps: [10.85],
    },
    {
      // review and publish
      from: 11.4,
      titles: [
        { t: 11.6, text: 'You see it <i>first</i>.' },
        { t: 15.6, text: 'Then <i>you</i><br>press Publish.' },
        { t: 18.1, text: 'And it is <i>live</i>.' },
      ],
      screens: [
        { t: 0, img: 'review-full', scroll: [{ t: 0, y: 140 }] },
        { t: 13.0, img: 'review-full-before', fade: 0.2, scroll: [{ t: 0, y: 140 }] },
        {
          t: 14.4,
          img: 'review-full',
          fade: 0.2,
          scroll: [
            { t: 14.6, y: 140 },
            { t: 16.2, y: 900 },
          ],
        },
        { t: 17.9, img: 'live-after', fade: 0.35 },
      ],
      camera: [
        cam(11.4),
        cam(12.2, { fy: 400, z: 1.12 }),
        cam(16.0, { fy: 420, z: 1.12 }),
        cam(16.8, { fy: 440, z: 1.3 }),
        cam(17.7, { fy: 440, z: 1.3 }),
        cam(18.6, { fy: 500, z: 1.08 }),
        cam(20.3, { fy: 520, z: 1.15 }),
      ],
      fingers: [
        finger(12.3, 200, 470, 0),
        finger(12.9, 105, 272),
        finger(13.8, 105, 272),
        finger(14.3, 284, 272),
        finger(14.7, 284, 272),
        finger(15.2, 300, 560, 0),
        finger(16.4, 300, 560, 0),
        finger(17.1, 195, 473),
        finger(17.8, 195, 473),
        finger(18.1, 195, 473, 0),
      ],
      taps: [12.95, 14.35, 17.3],
    },
    {
      // touch
      from: 20.3,
      titles: [{ t: 20.5, text: 'Or shape it<br>with your <i>finger</i>.' }],
      screens: [
        { t: 0, img: 'touch-0' },
        { t: 21.75, img: 'touch-1' },
        { t: 22.8, img: 'touch-2' },
        { t: 23.05, img: 'touch-3' },
        { t: 23.3, img: 'touch-4' },
        { t: 24.4, img: 'touch-5', fade: 0.15 },
      ],
      camera: [
        cam(20.3),
        cam(21.2),
        cam(22.0, { fy: 340, z: 1.28, dy: -90 }),
        cam(25.4, { fy: 345, z: 1.34, dy: -90 }),
      ],
      fingers: [
        finger(20.9, 300, 520, 0),
        finger(21.6, 195, 325),
        finger(22.1, 195, 325),
        finger(22.6, 351, 361),
        finger(23.4, 368, 383),
        finger(23.9, 368, 383),
        finger(24.3, 330, 420, 0),
      ],
      taps: [21.7],
      chips: [{ t: 23.5, until: 25.3, text: 'Size and colour, no code' }],
    },
    {
      // doctor
      from: 25.2,
      night: true,
      titles: [{ t: 25.4, text: 'Something off?<br>Ask <i>Site Doctor</i>.' }],
      screens: [
        { t: 0, img: 'doctor-0' },
        ...typing(26.2, 0.07, 'dtype', 11),
        {
          t: 27.7,
          img: 'doctor-full',
          fade: 0.3,
          scroll: [
            { t: 28.4, y: 560 },
            { t: 30.3, y: 1500 },
          ],
        },
      ],
      camera: [
        cam(25.2),
        cam(25.6),
        cam(26.3, { fy: 440, z: 1.3 }),
        cam(27.4, { fy: 440, z: 1.3 }),
        cam(28.1, { fy: 320, z: 1.12, dy: -60 }),
        cam(30.8, { fy: 390, z: 1.18 }),
      ],
      fingers: [
        finger(25.7, 250, 600, 0),
        finger(26.1, 130, 443),
        finger(26.4, 250, 520, 0),
        finger(26.8, 250, 520, 0),
        finger(27.3, 340, 443),
        finger(27.7, 340, 443),
        finger(27.9, 340, 443, 0),
      ],
      taps: [26.15, 27.45],
      chips: [{ t: 28.9, until: 30.9, text: 'Free, with steps to fix it' }],
    },
    { from: 30.8, night: true, end: true },
  ],
};
