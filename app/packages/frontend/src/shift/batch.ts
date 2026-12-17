import type { UniversalAppSchema } from '@rayfin-app/shared';

import { getRayfinClient } from '@/lib/rayfin-client';

/**
 * Bulk create/delete for the import: many aliased mutations in one GraphQL
 * document (one request per BATCH rows instead of one per row).
 *
 * Rayfin has no bulk API, so this uses two non-public members of the entity
 * client (`buildCreateMutationString`, `buildDeleteMutationString`,
 * `graphqlClient.mutation`) behind one guarded adapter.
 */

export const BATCH = 100;
/** The backend refuses a query longer than 65,536; stay well below, counted in UTF-8 bytes. */
export const MAX_DOC_BYTES = 60_000;

type EntityName = keyof UniversalAppSchema;
type Row = Record<string, unknown>;

// ---------------------------------------------------------------- pure helpers

/** `mutation { createX(item: …) { … } }` → `createX(item: …) { … }` */
export function innerMutation(single: string): string {
  return single
    .replace(/^\s*mutation\s*\{/, '')
    .replace(/\}\s*$/, '')
    .trim();
}

const utf8 = new TextEncoder();
export const byteLength = (s: string) => utf8.encode(s).length;

/**
 * Packs single-row mutations into batch documents. A batch closes at
 * `maxRows` rows or when adding the next row would make the document exceed
 * `maxBytes` UTF-8 bytes, whichever comes first. A row that alone exceeds the
 * limit throws, naming `entity`. Returns each document with its row count;
 * rows stay in input order across documents.
 */
export function packBatches(
  singles: string[],
  entity: string,
  prefix = 'm',
  maxRows = BATCH,
  maxBytes = MAX_DOC_BYTES,
): { doc: string; count: number }[] {
  const out: { doc: string; count: number }[] = [];
  const inner = singles.map(innerMutation);
  // doc = 'mutation {' + NL + lines.join(NL) + NL + '}'
  const frame = byteLength(buildBatchDocument([]));
  let start = 0;
  let bytes = frame;
  const close = (end: number) => {
    if (end > start) {
      const doc = buildBatchDocument(singles.slice(start, end), prefix);
      out.push({ doc, count: end - start });
    }
    start = end;
    bytes = frame;
  };
  for (let i = 0; i < inner.length; i++) {
    const lineBytes = (n: number) => byteLength(`${prefix}${n}: ${inner[i]}`) + (n > 0 ? 1 : 0);
    if (i - start >= maxRows || bytes + lineBytes(i - start) > maxBytes) close(i);
    const add = lineBytes(i - start);
    if (frame + add > maxBytes)
      throw new Error(
        `${entity}: 1 行の取込データが大きすぎます（${frame + add} バイト、上限 ${maxBytes}）。行 ${i + 1}`,
      );
    bytes += add;
  }
  close(inner.length);
  for (const b of out)
    if (byteLength(b.doc) > maxBytes) throw new Error(`${entity}: 一括文書のサイズ計算が合いません`);
  return out;
}

/** One document with each single-row mutation aliased `${prefix}0..N` in input order. */
export function buildBatchDocument(singles: string[], prefix = 'm'): string {
  return `mutation {\n${singles.map((s, i) => `${prefix}${i}: ${innerMutation(s)}`).join('\n')}\n}`;
}

/**
 * Maps a batch response back to ids in input order. Accepts `{ data: {m0…} }`
 * or `{ m0… }` (the client may or may not unwrap `data`). Throws if any alias
 * is missing or has no id, so a partial batch never goes unnoticed.
 */
export function idsFromResponse(result: unknown, count: number, prefix = 'm'): string[] {
  const r = (result ?? {}) as Row;
  const data = (r.data && typeof r.data === 'object' ? r.data : r) as Row;
  const ids: string[] = [];
  const missing: number[] = [];
  for (let i = 0; i < count; i++) {
    const v = data[`${prefix}${i}`] as { id?: unknown } | null | undefined;
    if (v && typeof v.id === 'string') ids.push(v.id);
    else missing.push(i);
  }
  if (missing.length)
    throw new Error(`一括処理の応答に ${missing.length}/${count} 件の結果がありません（例: ${prefix}${missing[0]}）。`);
  return ids;
}

// ---------------------------------------------------------------- adapter

interface BatchInternals {
  buildCreate(row: Row): string;
  buildDelete(id: string): string;
  mutation(doc: string): Promise<unknown>;
}

export const INTERNALS_CHANGED = 'Rayfin client internals changed: batch import unavailable';

/** The one place that touches non-public client members; throws if they are gone. */
export function batchInternals(entityClient: unknown): BatchInternals {
  const ec = entityClient as {
    buildCreateMutationString?: unknown;
    buildDeleteMutationString?: unknown;
    graphqlClient?: { mutation?: unknown };
  } | null;
  if (
    !ec ||
    typeof ec.buildCreateMutationString !== 'function' ||
    typeof ec.buildDeleteMutationString !== 'function' ||
    !ec.graphqlClient ||
    typeof ec.graphqlClient.mutation !== 'function'
  )
    throw new Error(INTERNALS_CHANGED);
  const buildCreate = ec.buildCreateMutationString as (row: Row) => string;
  const buildDelete = ec.buildDeleteMutationString as (where: { id: string }) => string;
  const gql = ec.graphqlClient as { mutation(doc: string): Promise<unknown> };
  return {
    buildCreate: (row) => buildCreate.call(ec, row),
    buildDelete: (id) => buildDelete.call(ec, { id }),
    mutation: (doc) => gql.mutation(doc),
  };
}

async function internalsFor(entity: EntityName): Promise<BatchInternals> {
  const c = await getRayfinClient();
  return batchInternals(c.data[entity]);
}

// ---------------------------------------------------------------- batch ops

/**
 * Creates rows in size-bounded batches (`packBatches`), one after another. Returns the
 * new ids in input order. `onDone(n)` gets the rows completed in each batch.
 */
export async function batchCreate(
  entity: EntityName,
  rows: Row[],
  onDone?: (n: number) => void,
  internals?: BatchInternals,
): Promise<string[]> {
  if (!rows.length) return [];
  const api = internals ?? (await internalsFor(entity));
  const ids: string[] = [];
  for (const { doc, count } of packBatches(rows.map((r) => api.buildCreate(r)), entity)) {
    ids.push(...idsFromResponse(await api.mutation(doc), count));
    onDone?.(count);
  }
  return ids;
}

/** Deletes rows by id in size-bounded batches (`packBatches`), one after another. */
export async function batchDelete(
  entity: EntityName,
  ids: string[],
  onDone?: (n: number) => void,
  internals?: BatchInternals,
): Promise<void> {
  if (!ids.length) return;
  const api = internals ?? (await internalsFor(entity));
  for (const { doc, count } of packBatches(ids.map((id) => api.buildDelete(id)), entity, 'd')) {
    idsFromResponse(await api.mutation(doc), count, 'd');
    onDone?.(count);
  }
}
