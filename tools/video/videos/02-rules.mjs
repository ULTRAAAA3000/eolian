// On a computer: facts and rules the owner sets, and an agent that cannot break them.
import { logo, end, camera, finger } from './common.mjs';
const cam = camera(900, 900);
const address = 'eolian.app/dashboard';
const scroll = (y) => [{ t: 0, y }];

export default {
  length: 27.5,
  logo,
  end,
  scenes: [
    {
      from: 0,
      night: true,
      big: [
        { t: 0.1, until: 2.1, text: 'AI writes<br>your website.' },
        { t: 2.1, text: 'What if it gets<br>something <i>wrong</i>?' },
      ],
    },
    {
      from: 4.2,
      device: 'window',
      address,
      titles: [{ t: 4.4, text: 'Set your facts<br>and rules <i>once</i>.' }],
      screens: [
        { t: 0, img: 'c-proposed' },
        { t: 9.3, img: 'c-confirmed' },
      ],
      camera: [
        cam(4.2),
        cam(5.4),
        cam(6.4, { fy: 380, z: 1.3 }),
        cam(8.0, { fy: 420, z: 1.38 }),
        cam(9.2, { fy: 430, z: 1.38 }),
        cam(10.4, { fy: 430, z: 1.3 }),
        cam(11.4, { fy: 640, z: 1.36 }),
      ],
      fingers: [
        finger(7.4, 560, 700, 0),
        finger(8.7, 202, 524),
        finger(9.5, 202, 524),
        finger(10.0, 300, 600, 0),
      ],
      taps: [8.85],
    },
    {
      from: 12,
      device: 'window',
      address,
      titles: [
        { t: 12.2, text: 'Then AI writes<br>a <i>claim</i>.' },
        { t: 15.6, text: 'Your rule says no.<br>It does <i>not</i> go live.' },
      ],
      screens: [
        {
          t: 0,
          img: 'c-blocked',
          scroll: [
            { t: 14.9, y: 140 },
            { t: 16.1, y: 520 },
          ],
        },
      ],
      camera: [
        cam(12),
        cam(13.0),
        cam(14.0, { fx: 640, fy: 620, z: 1.85 }),
        cam(15.0, { fx: 640, fy: 630, z: 1.9 }),
        cam(16.3, { fy: 610, z: 1.08 }),
        cam(19.2, { fy: 620, z: 1.09 }),
      ],
      fingers: [finger(16.6, 720, 850, 0), finger(17.6, 520, 755), finger(19.2, 520, 755)],
      taps: [17.9],
      callouts: [{ t: 16.5, until: 19.6, img: 'c-finding', top: 1430 }],
    },
    {
      from: 19.2,
      device: 'window',
      address,
      titles: [{ t: 19.4, text: 'Fixed. Now you<br>can <i>publish</i>.' }],
      screens: [{ t: 0, img: 'c-fixed', scroll: scroll(520) }],
      camera: [
        cam(19.2, { fx: 640, fy: 260, z: 1.6 }),
        cam(20.6, { fx: 640, fy: 270, z: 1.65 }),
        cam(21.8, { fy: 610, z: 1.08 }),
        cam(24, { fy: 620, z: 1.09 }),
      ],
      fingers: [finger(21.3, 700, 860, 0), finger(22.4, 450, 731), finger(24, 450, 731)],
      taps: [22.6],
    },
    { from: 23.6, night: true, end: true },
  ],
};
