declare module "exifr/dist/lite.esm.mjs" {
  export function parse(
    input: Blob | ArrayBuffer | string,
    options?: string[] | Record<string, unknown>,
  ): Promise<Record<string, unknown> | undefined>;
}
