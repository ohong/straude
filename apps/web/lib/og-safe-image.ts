import { isAllowedAvatarUrl, isFirstPartyPublicStorageUrl } from "@/lib/storage";


const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const FETCH_TIMEOUT_MS = 3_000;

export function loadSafeOgAvatar(
  url: string | null | undefined,
): Promise<string | null> {
  return loadSafeOgImage(url, isAllowedAvatarUrl);
}

export function loadSafeOgPostImage(
  url: string | null | undefined,
): Promise<string | null> {
  return loadSafeOgImage(url, (candidate) =>
    isFirstPartyPublicStorageUrl(candidate, "post-images"),
  );
}

async function loadSafeOgImage(
  url: string | null | undefined,
  isAllowed: (url: string) => boolean,
): Promise<string | null> {
  if (typeof url !== "string" || !url || !isAllowed(url)) return null;

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;

    const declaredLength = Number(res.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
      return null;
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > MAX_IMAGE_BYTES) return null;

    const mime = sniffMime(buf);
    if (!mime) return null;

    return `data:${mime};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

function sniffMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)
    return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    return "image/jpeg";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46)
    return "image/gif";
  return null;
}
