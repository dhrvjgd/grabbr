export {
  decodeMediaUrl,
  isPlaylistUrl,
  isSupportedMediaUrl,
  isValidUrl,
  MediaUrlSchema,
  normalizeMediaUrl,
  validateExternalHttpUrl,
} from "./url";
export type { MediaUrl } from "./url";

export type DeepKeyOf<T> = {
  [K in keyof T & string]: NonNullable<T[K]> extends ReadonlyArray<unknown>
    ? K
    : NonNullable<T[K]> extends object
      ? K | `${K}.${DeepKeyOf<NonNullable<T[K]>>}`
      : K;
}[keyof T & string];

export type DeepValue<T, K extends string> = K extends `${infer A}.${infer B}`
  ? A extends keyof T
    ? DeepValue<NonNullable<T[A]>, B>
    : never
  : K extends keyof T
    ? T[K]
    : never;
