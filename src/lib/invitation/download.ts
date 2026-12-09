import { EVENT, THEMES } from '../../../shared/event-config';
import { renderInvitation, type InvitationData } from './render';

/**
 * Export scales:
 *  - PNG  1.6× → 1728 × 2445. Print-worthy, roughly 40 % smaller than the old
 *           2160 × 3056 file, and well above the resolution a 300 dpi A5 print
 *           needs.
 *  - PDF  2×  → sharp A4 page, encoded as JPEG at 0.92 to keep the file small.
 *  - Share 1080 px wide JPEG for messaging apps.
 */

function fileSlug(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 48);
  return cleaned || 'guest';
}

function baseName(data: InvitationData): string {
  return `AAGAAZ-${THEMES[data.theme].name.replace(/\s+/g, '-')}-${fileSlug(data.name)}`;
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Release the backing store so a large render does not linger in memory. */
function release(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

export async function downloadInvitationPng(data: InvitationData): Promise<void> {
  const canvas = await renderInvitation(data, 1.6);
  try {
    const blob = await toBlob(canvas, 'image/png');
    if (!blob) throw new Error('Your browser could not encode the PNG. Try again, or take a screenshot of the artwork.');
    saveBlob(blob, `${baseName(data)}.png`);
  } finally {
    release(canvas);
  }
}

export async function downloadInvitationPdf(data: InvitationData): Promise<void> {
  const canvas = await renderInvitation(data, 2);
  try {
    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    const jpeg = canvas.toDataURL('image/jpeg', 0.92);
    pdf.addImage(jpeg, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    pdf.setProperties({
      title: `AAGAAZ — ${data.name}`,
      subject: `${EVENT.tagline} · ${EVENT.dateLabel}`,
      author: 'AAGAAZ',
      keywords: `${data.ticketCode}, ${THEMES[data.theme].name}`,
    });
    pdf.save(`${baseName(data)}.pdf`);
  } finally {
    release(canvas);
  }
}

export async function downloadInvitationShare(data: InvitationData): Promise<void> {
  const source = await renderInvitation(data, 1.6);
  try {
    const target = document.createElement('canvas');
    target.width = 1080;
    target.height = Math.round((1080 * source.height) / source.width);
    const ctx = target.getContext('2d');
    if (!ctx) throw new Error('Your browser could not prepare the share image.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, target.width, target.height);
    const blob = await toBlob(target, 'image/jpeg', 0.88);
    if (!blob) throw new Error('Your browser could not encode the image.');
    saveBlob(blob, `${baseName(data)}-share.jpg`);
    release(target);
  } finally {
    release(source);
  }
}
