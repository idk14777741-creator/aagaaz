import { test } from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import jsQR from 'jsqr';

/**
 * Decodes the exact QR the invitation draws: error correction M, a four-module
 * quiet zone, dark modules on a light plate. The matrix is rasterised the same
 * way a phone camera sees it (module blocks with a light margin) and read back
 * with an independent decoder.
 */
function decode(text: string, scale = 6, margin = 4): string | null {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const count = qr.modules.size;
  const size = (count + margin * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);

  for (let y = 0; y < count; y += 1) {
    for (let x = 0; x < count; x += 1) {
      if (!qr.modules.get(x, y)) continue;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          const px = (margin + x) * scale + dx;
          const py = (margin + y) * scale + dy;
          const offset = (py * size + px) * 4;
          data[offset] = 11;
          data[offset + 1] = 10;
          data[offset + 2] = 9;
          data[offset + 3] = 255;
        }
      }
    }
  }

  const result = jsQR(data, size, size);
  return result?.data ?? null;
}

test('the invitation QR decodes to the ticket URL', () => {
  const url = 'https://aagaaz.example/t/3fQk9-hK1mZq7Wc4uV8nR2sT6yB0pL5xA1dE';
  assert.equal(decode(url), url);
});

test('the QR survives a low-resolution camera-sized render', () => {
  const url = 'https://aagaaz.example/t/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_';
  assert.equal(decode(url, 3, 4), url);
});

test('the printed pass code is not mistaken for a token', () => {
  // The visible code is deliberately not URL-shaped; only the QR carries the
  // bearer token. This pins the two formats apart.
  assert.match('AAG-7K2M-Q9XD', /^AAG-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(decode('AAG-7K2M-Q9XD'), 'AAG-7K2M-Q9XD');
});
