/// <reference lib="webworker" />
import libheif from "libheif-js/libheif-wasm/libheif-bundle.mjs";

/*
 * Decodes HEIC photos (iPhones) for browsers that can't: Chrome, Edge and the
 * Windows app. Runs off the main thread, and only loads when it's needed.
 */
const lib = libheif();

self.onmessage = (e: MessageEvent<{ id: number; bytes: Uint8Array }>) => {
  const { id, bytes } = e.data;
  const fail = (error: string) => self.postMessage({ id, error });
  try {
    const images = new lib.HeifDecoder().decode(bytes);
    const image = images.find((i) => i.is_primary?.()) ?? images[0];
    if (!image) return fail("No picture inside");
    const width = image.get_width();
    const height = image.get_height();
    image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (out) => {
      if (out) self.postMessage({ id, data: out.data, width, height }, [out.data.buffer]);
      else fail("Couldn't decode");
      for (const i of images) i.free?.();
    });
  } catch (err) {
    fail(err instanceof Error ? err.message : "Couldn't decode");
  }
};
