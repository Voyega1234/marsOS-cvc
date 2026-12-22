/**
 * Mars Report: the MarsOS logo in the top-right corner of every report file. It is the same picture the app shows
 * (sidebar, login), used as it is: the logo alone, no name next to it. The file is a square PNG.
 */
export const MARS_LOGO_SRC = "/logos/convertcake-mark.png";

export interface MarsLogo { dataUrl: string; data: Uint8Array }

let loading: Promise<MarsLogo | null> | null = null;

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Browser only, read once. null when it cannot be read: the report is still made, without the logo. */
export function loadMarsLogo(): Promise<MarsLogo | null> {
  if (!loading) {
    loading = fetch(MARS_LOGO_SRC, { credentials: "same-origin" })
      .then(async (res) => {
        if (!res.ok) return null;
        const blob = await res.blob();
        const [dataUrl, buffer] = await Promise.all([toDataUrl(blob), blob.arrayBuffer()]);
        return { dataUrl, data: new Uint8Array(buffer) };
      })
      .catch(() => null);
    // a failed read may work on the next download
    loading.then((x) => { if (!x) loading = null; });
  }
  return loading;
}

/**
 * The logo for a page drawn in HTML. `tile` puts it on a white rounded square, for a dark background where the blue
 * logo would not stand out. `style` places it.
 */
export function logoMarkup(src: string | null | undefined, size: number, style: string, tile = false): string {
  if (!src || !src.startsWith("data:image/")) return "";
  const img = (s: number, extra = "") => `<img alt="" src="${src}" style="display:block;width:${s}px;height:${s}px;max-width:none;object-fit:contain;${extra}">`;
  if (!tile) return img(size, style);
  const pad = Math.round(size * 0.18);
  return `<div data-logo style="box-sizing:border-box;width:${size}px;height:${size}px;padding:${pad}px;border-radius:${Math.round(size * 0.24)}px;background:#FFFFFF;${style}">${img(size - pad * 2)}</div>`;
}
