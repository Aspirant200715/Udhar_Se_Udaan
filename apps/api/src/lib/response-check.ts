import { z } from 'zod';

const cache = new WeakMap<z.ZodTypeAny, z.ZodTypeAny>();

/**
 * Copy of a schema in which every object, at any depth, rejects unknown keys.
 * Zod objects strip unknown keys by default, which would hide a handler leaking extra fields.
 * Covers the schema kinds used in responses: object, array, nullable, optional, union.
 */
export function deepStrict(schema: z.ZodTypeAny): z.ZodTypeAny {
  const hit = cache.get(schema);
  if (hit) return hit;

  let out: z.ZodTypeAny = schema;
  if (schema instanceof z.ZodObject) {
    const shape = Object.fromEntries(
      Object.entries(schema.shape as z.ZodRawShape).map(([k, v]) => [k, deepStrict(v)]),
    );
    out = new z.ZodObject({ ...schema._def, shape: () => shape, unknownKeys: 'strict' });
  } else if (schema instanceof z.ZodArray) {
    out = new z.ZodArray({ ...schema._def, type: deepStrict(schema.element) });
  } else if (schema instanceof z.ZodNullable) {
    out = deepStrict(schema.unwrap()).nullable();
  } else if (schema instanceof z.ZodOptional) {
    out = deepStrict(schema.unwrap()).optional();
  } else if (schema instanceof z.ZodUnion) {
    out = z.union((schema.options as z.ZodTypeAny[]).map(deepStrict) as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);
  }
  cache.set(schema, out);
  return out;
}

/**
 * Checks a handler's result against the route's response schema and returns what may be sent.
 * - strict (dev/test): unknown keys anywhere are an error, so contract drift fails tests.
 * - lenient (production): unknown keys are stripped, so a stray field (a hash, an internal id) never
 *   reaches the client; a wrong shape is still an error.
 */
export function checkResponse<T extends z.ZodTypeAny>(schema: T, data: unknown, strict: boolean) {
  return (strict ? deepStrict(schema) : schema).safeParse(data) as z.SafeParseReturnType<unknown, z.infer<T>>;
}
