declare module "libheif-js/libheif-wasm/libheif-bundle.mjs" {
  interface Pixels {
    data: Uint8ClampedArray<ArrayBuffer>;
    width: number;
    height: number;
  }
  interface HeifImage {
    get_width(): number;
    get_height(): number;
    is_primary?(): boolean;
    display(target: Pixels, done: (out: Pixels | null) => void): void;
    free?(): void;
  }
  export default function libheif(): { HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] } };
}
