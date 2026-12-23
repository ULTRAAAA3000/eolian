// Big words first, then Site Doctor on a computer: can AI assistants read your website?
import { logo, end, camera, finger } from './common.mjs';
const cam = camera(900, 900);

export default {
  length: 27,
  logo,
  end,
  scenes: [
    {
      from: 0,
      night: true,
      big: [
        { t: 0.1, text: 'People now<br>ask <i>AI</i>.' },
        { t: 1.6, text: 'Can AI read<br>your <i>website</i>?' },
      ],
    },
    {
      from: 4,
      big: [
        { t: 4.2, cls: 'small', text: 'Things that can stop it' },
        { t: 4.6, cls: 'item', text: 'robots.txt blocks AI' },
        { t: 5.3, cls: 'item', text: 'No title or description' },
        { t: 6.0, cls: 'item', text: 'Text needs JavaScript' },
        { t: 6.7, cls: 'item', text: 'No Markdown for agents' },
      ],
    },
    {
      from: 9.4,
      device: 'window',
      address: 'eolian.app/doctor',
      titles: [
        { t: 9.6, text: '<i>Site Doctor</i><br>checks them all.' },
        { t: 14.4, text: 'Each problem comes<br>with the <i>fix</i>.' },
        { t: 20.4, text: 'Free.<br>No <i>account</i>.' },
      ],
      screens: [
        {
          t: 0,
          img: 'd-full',
          scroll: [
            { t: 12.0, y: 540 },
            { t: 13.6, y: 780 },
            { t: 15.8, y: 830 },
            { t: 17.6, y: 1180 },
            { t: 18.8, y: 1200 },
            { t: 20.2, y: 1500 },
            { t: 21.4, y: 540 },
          ],
        },
      ],
      camera: [
        cam(9.4),
        cam(10.4),
        cam(11.2, { fx: 250, fy: 250, z: 1.7 }),
        cam(12.2, { fx: 260, fy: 255, z: 1.75 }),
        cam(13.6, { fx: 590, fy: 420, z: 1.6 }),
        cam(20.2, { fx: 590, fy: 440, z: 1.65 }),
        cam(21.6, { fy: 430, z: 1 }),
        cam(23, { fy: 440, z: 1.02 }),
      ],
    },
    { from: 23, night: true, end: true },
  ],
};
