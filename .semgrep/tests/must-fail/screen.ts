import 'tesseract.js';

declare function getDisplayMedia(constraints?: unknown): Promise<unknown>;
declare function html2canvas(el: unknown): Promise<unknown>;
declare const desktopCapturer: { getSources(opts: unknown): Promise<unknown> };
declare const Tesseract: { recognize(img: unknown): Promise<unknown> };

export async function capture(el: unknown): Promise<void> {
  await navigator.mediaDevices.getDisplayMedia({ video: true });
  await getDisplayMedia();
  await html2canvas(el);
  await desktopCapturer.getSources({ types: ['screen'] });
  await Tesseract.recognize(el);
}
