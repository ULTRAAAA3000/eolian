// Just the website, full screen: it changes with one sentence, and every version is kept.
import { logo, end, camera, finger } from './common.mjs';
const cam = camera(390, 693);
const phone = camera(390, 780);

export default {
  length: 24,
  logo,
  end,
  scenes: [
    {
      from: 0,
      device: 'full',
      titles: [
        { t: 0, text: 'This website has<br>no <i>admin panel</i>.' },
        { t: 2.6, text: 'You just <i>ask</i>.' },
      ],
      screens: [
        { t: 0, img: 's-start' },
        { t: 5.0, img: 's-hours', wipe: true, fade: 0.8 },
        { t: 8.6, img: 's-german', wipe: true, fade: 0.8 },
        { t: 11.8, img: 's-dark', wipe: true, fade: 0.8 },
      ],
      camera: [cam(0), cam(4.6), cam(5.6, { z: 1.06 }), cam(14, { z: 1.08 })],
      prompts: [
        { t: 2.9, until: 5.0, text: 'Add Sunday hours' },
        { t: 6.5, until: 8.6, text: 'Translate it to German' },
        { t: 10.0, until: 11.8, text: 'Make it dark' },
      ],
    },
    {
      from: 14.2,
      titles: [
        { t: 14.4, text: 'Every version<br>is <i>saved</i>.' },
        { t: 17.2, text: 'Go back<br>any <i>time</i>.' },
      ],
      screens: [
        { t: 0, img: 's-history' },
        { t: 18.6, img: 's-start', fade: 0.3 },
      ],
      camera: [
        phone(14.2),
        phone(15.2),
        phone(16.4, { fy: 370, z: 1.18 }),
        phone(18.4, { fy: 380, z: 1.22 }),
        phone(19.4),
      ],
      fingers: [
        finger(16.8, 250, 700, 0),
        finger(17.9, 310, 485),
        finger(18.4, 310, 485),
        finger(18.7, 310, 485, 0),
      ],
      taps: [18.05],
    },
    { from: 20.2, night: true, end: true },
  ],
};
