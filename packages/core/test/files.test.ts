import { describe, expect, it } from 'vitest';
import { readTar, writeTar } from '../src/archive';
import { safeFile } from '../src/files';
import { PNG } from './fixtures';
import { setup } from './helpers';

const enc = (s: string) => new TextEncoder().encode(s);
const bytes = (...parts: (number[] | Uint8Array | string)[]) =>
  Uint8Array.from(parts.flatMap((p) => [...(typeof p === 'string' ? enc(p) : p)]));

describe('what may be stored', () => {
  it('judges files by content, not by name', () => {
    const program = bytes('MZ', [0x90, 0, 3, 0]);
    for (const path of ['a.png', 'a.woff2', 'a.pdf', 'a.txt', 'a', 'a.exe', 'a.zip']) {
      expect(() => safeFile(path, program), path).toThrow(path);
    }
    expect(() => safeFile('a.jpg', enc('<script>alert(1)</script>'))).toThrow('not a picture');
    expect(safeFile('a.ico', PNG).length).toBeGreaterThan(0);
  });

  it('refuses active SVG and PDF', () => {
    for (const svg of [
      '<svg><script>x()</script></svg>',
      '<svg onload="x()"></svg>',
      '<svg/onload=x()>',
      '<svg id=">" onload="x()"></svg>',
      '<svg><a href="java&#10;script:x()"/></svg>',
      '<?xml-stylesheet type="text/xsl" href="a.xsl"?><svg/>',
      '<svg><a href="jav&#x61;script:x()"/></svg>',
      '<svg><foreignObject/></svg>',
    ]) {
      expect(() => safeFile('a.svg', enc(svg)), svg).toThrow('not accepted');
    }
    const fine = enc('<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>');
    expect(safeFile('a.svg', fine)).toBe(fine);
    expect(() => safeFile('a.pdf', enc('%PDF-1.7 /JavaScript (x)'))).toThrow('PDF');
    expect(() => safeFile('a.pdf', enc('%PDF-1.7 /J#53 (x)'))).toThrow('PDF');
    const packed = enc('%PDF-1.7 stream\n/JS (noise)\nendstream');
    expect(safeFile('a.pdf', packed)).toBe(packed);
  });

  it('cuts what is appended to a picture', () => {
    expect(safeFile('a.png', bytes(PNG, 'PK hidden archive'))).toEqual(PNG);
    const gif = bytes(
      'GIF89a',
      [1, 0, 1, 0, 0, 0, 0],
      [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0],
      [2, 2, 68, 1, 0],
      [0x3b],
    );
    expect(safeFile('a.gif', bytes(gif, 'tail'))).toEqual(gif);
  });

  it('strips camera metadata from a JPEG but keeps which way up it is', () => {
    const exif = bytes(
      'Exif',
      [0, 0],
      'MM',
      [0, 42, 0, 0, 0, 8, 0, 1],
      [1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0],
      [0, 0, 0, 0],
      'GPS-SECRET',
    );
    const jpeg = bytes(
      [0xff, 0xd8],
      [0xff, 0xe1, 0, exif.length + 2],
      exif,
      [0xff, 0xda, 0, 2],
      [1, 2, 0xff, 0, 3],
      [0xff, 0xd9],
      'tail',
    );
    const out = new TextDecoder('latin1').decode(safeFile('a.jpg', jpeg));
    expect(out).not.toContain('GPS-SECRET');
    expect(out).not.toContain('tail');
    expect(out).toContain('Exif');
    expect([...safeFile('a.jpg', jpeg)].slice(-9)).toEqual(
      [0xff, 0xda, 0, 2, 1, 2, 0xff, 0, 3, 0xff, 0xd9].slice(-9),
    );
  });

  it('leaves refused files out of an import instead of failing it', () => {
    const tar = writeTar([
      { path: 'index.html', content: enc('<h1>x</h1>') },
      { path: 'tool.exe', content: enc('MZ') },
    ]);
    const read = readTar(tar, { maxFiles: 10, maxFileBytes: 1000, maxTotalBytes: 10000 });
    expect(read.files.map((f) => f.path)).toEqual(['index.html']);
    expect(read.skipped[0]!.path).toBe('tool.exe');
  });

  it('applies to every write to the draft, all or nothing', async () => {
    const { core } = await setup();
    const s = await core.createSite({ name: 'Cafe' });
    await expect(
      core.writeDraft(s.id, [
        { path: 'index.html', content: enc('<h1>x</h1>') },
        { path: 'setup.png', content: bytes('MZ', [0, 0]) },
      ]),
    ).rejects.toThrow('setup.png');
    expect((await core.draftStatus(s.id)).exists).toBe(false);
  });
});
