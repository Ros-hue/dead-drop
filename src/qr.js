import QRCode from 'qrcode';
import { Html5Qrcode } from 'html5-qrcode';

export async function makeQR(payload, options = {}) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  if (text.length > 9000) throw new Error('This report is too large for a single QR code. Remove long text or attachments and try again.');
  return QRCode.toDataURL(text, {
    width: options.width || 360,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0b1220', light: '#ffffff' }
  });
}

export class CameraScanner {
  constructor(elementId, onDecoded) {
    this.elementId = elementId;
    this.onDecoded = onDecoded;
    this.instance = null;
    this.running = false;
    this.locked = false;
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera access is unavailable. Use HTTPS or localhost and allow camera permission.');
    }
    if (this.running) return;
    this.instance = new Html5Qrcode(this.elementId, { verbose: false });
    await this.instance.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1.0 },
      async (decodedText) => {
        if (this.locked) return;
        this.locked = true;
        try {
          await this.onDecoded(decodedText);
        } finally {
          window.setTimeout(() => { this.locked = false; }, 1500);
        }
      },
      () => {}
    );
    this.running = true;
  }

  async stop() {
    if (!this.instance) return;
    try {
      if (this.running) await this.instance.stop();
      await this.instance.clear();
    } catch (error) {
      console.warn('Scanner cleanup:', error);
    }
    this.running = false;
    this.instance = null;
    this.locked = false;
  }
}

export function parseQR(rawText) {
  if (typeof rawText !== 'string' || rawText.length > 12000) throw new Error('QR payload is empty or too large.');
  let payload;
  try { payload = JSON.parse(rawText); }
  catch { throw new Error('This QR code does not contain a valid DeadDrop JSON payload.'); }
  if (!payload || typeof payload !== 'object' || !String(payload.type || '').startsWith('deaddrop.')) {
    throw new Error('This QR code is not a DeadDrop payload.');
  }
  return payload;
}
