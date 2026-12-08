import { BUCKET, supabase } from "./supabase";

const MAX_SIDE = 2400;
const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

// Re-draws the image on a canvas and saves a new JPEG. Only pixels are copied,
// so GPS location, camera details and all other metadata are left behind.
export async function cleanImage(file: File, output: "image/jpeg" | "image/png" = "image/jpeg"): Promise<Blob> {
  if (file.size > MAX_INPUT_BYTES) throw new Error("That photo is larger than 25 MB.");
  if (file.type && !ACCEPTED.includes(file.type)) throw new Error("Use a JPEG, PNG or WebP photo.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("This photo format can't be read here. Save it as JPEG and try again.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't process photos.");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, output, 0.86));
  if (!blob) throw new Error("Could not process the photo.");
  if (blob.size > 10 * 1024 * 1024) throw new Error("The processed photo is still over 10 MB.");
  return blob;
}

export async function upload(path: string, blob: Blob): Promise<void> {
  const contentType = path.endsWith(".png") ? "image/png" : "image/jpeg";
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType, upsert: false });
  if (error) throw error;
}

export async function removeFiles(paths: string[]): Promise<void> {
  if (!paths.length) return;
  await supabase.storage.from(BUCKET).remove(paths);
}

// Private bucket: photos are shown through links that expire after an hour.
const cache = new Map<string, { url: string; until: number }>();

export async function signedUrls(paths: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const now = Date.now();
  const need = paths.filter((p) => {
    const hit = cache.get(p);
    if (hit && hit.until > now) {
      out[p] = hit.url;
      return false;
    }
    return true;
  });
  if (need.length) {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrls(need, 3600);
    for (const d of data ?? []) {
      if (d.signedUrl && d.path) {
        out[d.path] = d.signedUrl;
        cache.set(d.path, { url: d.signedUrl, until: now + 50 * 60_000 });
      }
    }
  }
  return out;
}
