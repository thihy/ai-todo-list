import {
  arr,
  bool,
  lit,
  num,
  obj,
  opt,
  str,
  union,
  unsafe,
  type Properties,
  type Schema,
} from '@earendil-works/pi-schema';

/**
 * Pi 1.9 moved tool schemas from `pi-ai`'s TypeBox-compatible `Type` export to
 * `@earendil-works/pi-schema`. Keep the small subset used by the app behind
 * the previous API so existing tool declarations stay readable.
 */
export type TSchema = Schema;
export type TProperties = Properties;

export const Type = {
  Array: arr,
  Boolean: bool,
  Literal: lit,
  Number: num,
  Object: (
    properties: Parameters<typeof obj>[0],
    options: Parameters<typeof obj>[1] = {},
  ) => obj(properties, { ...options, open: true }),
  Optional: opt,
  String: str,
  Union: union,
  Unsafe: unsafe,
};
