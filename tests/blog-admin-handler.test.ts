// Tes handler Edge Function blog-admin (index.ts) dengan Sanity & Supabase palsu.
// Fokus: id tanpa awalan jenis (dibuat lewat konektor Sanity) tidak boleh
// membuat, menimpa, menghapus, atau merujuk dokumen berjenis lain.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

const POST = '045d84d2-c973-45dd-ade4-b6610c8f65db';
const CAT = '71c59576-023d-4013-a263-cb2d1c3f311c';
const BARU = 'c0000000-0000-4000-8000-000000000009';
const AUTHOR = 'author-11111111-2222-3333-4444-555555555555';

let docs: { _id: string; _type: string }[] = [];
let mutations: any[] = [];
let queries: string[] = [];
let handler: (req: Request) => Promise<Response>;

function fakeQuery(query: string, params: any): unknown {
  queries.push(query);
  const pair = docs.filter((d) => d._id === params.id || d._id === params.draft);
  if (query.includes('"mainImageUrl"')) return pair;
  if (query === '*[_id in [$id, $draft]]._type') return pair.map((d) => d._type);
  if (query === '*[_id in $ids]{ _id, _type }') return docs.filter((d) => params.ids.includes(d._id));
  if (query.startsWith('count(*[_type ==') || query.startsWith('count(*[references(')) return 0;
  throw new Error(`Kueri tidak dikenal tes: ${query}`);
}

(globalThis as any).Deno = {
  env: { get: (k: string) => (({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', SANITY_WRITE_TOKEN: 'tok' }) as Record<string, string>)[k] },
  serve: (h: typeof handler) => { handler = h; },
};
globalThis.fetch = (async (input: any, init: any) => {
  const url = String(input);
  if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'admin' });
  if (url.includes('/rest/v1/admin_users')) return Response.json([{ role: 'admin' }]);
  const body = JSON.parse(init.body);
  if (url.includes('/data/query/')) return Response.json({ result: fakeQuery(body.query, body.params) });
  if (url.includes('/data/mutate/')) { mutations.push(...body.mutations); return Response.json({}); }
  throw new Error(`Permintaan tidak dikenal tes: ${url}`);
}) as typeof fetch;
await import('../supabase/functions/blog-admin/index.ts');

async function call(body: unknown) {
  const res = await handler(new Request('https://fn', { method: 'POST', headers: { Authorization: 'Bearer jwt' }, body: JSON.stringify(body) }));
  return { status: res.status, data: await res.json() };
}

const post = { title: 'Judul artikel', body: 'isi' };
const category = { title: 'Panduan', slug: 'panduan' };

beforeEach(() => {
  mutations = [];
  queries = [];
  docs = [{ _id: POST, _type: 'blogPost' }, { _id: CAT, _type: 'blogCategory' }, { _id: AUTHOR, _type: 'blogAuthor' }];
});

test('dokumen konektor yang ada bisa disimpan dan dihapus lewat jenisnya sendiri', async () => {
  assert.equal((await call({ action: 'save', id: POST, post })).status, 200);
  assert.equal((await call({ action: 'saveCategory', id: CAT, data: category })).status, 200);
  assert.deepEqual(mutations.map((m) => m.createOrReplace._id), [`drafts.${POST}`, CAT]);
  assert.equal((await call({ action: 'delete', id: POST })).status, 200);
  assert.equal((await call({ action: 'deleteCategory', id: CAT })).status, 200);
});

test('draft konektor yang belum terbit tetap bisa disimpan', async () => {
  docs = [{ _id: `drafts.${POST}`, _type: 'blogPost' }];
  assert.equal((await call({ action: 'save', id: POST, post })).status, 200);
});

test('id milik jenis lain ditolak tanpa menulis apa pun', async () => {
  for (const body of [
    { action: 'save', id: CAT, post },
    { action: 'delete', id: CAT },
    { action: 'saveCategory', id: POST, data: category },
    { action: 'deleteCategory', id: POST },
    { action: 'deleteAuthor', id: CAT },
  ]) assert.equal((await call(body)).status, 400, body.action);
  assert.deepEqual(mutations, []);
});

test('id tanpa awalan yang belum ada tidak pernah dibuat, jadi dua jenis tidak bisa berebut id', async () => {
  const hasil = await Promise.all([
    call({ action: 'save', id: BARU, post }),
    call({ action: 'saveCategory', id: BARU, data: category }),
  ]);
  assert.deepEqual(hasil.map((h) => h.status), [404, 404]);
  assert.deepEqual(mutations, []);
});

test('dokumen baru dari CMS tetap bisa dibuat', async () => {
  assert.equal((await call({ action: 'save', post })).status, 200);
  assert.equal((await call({ action: 'saveCategory', data: category })).status, 200);
  assert.equal(mutations.length, 2);
});

test('rujukan artikel ke dokumen berjenis lain ditolak', async () => {
  for (const salah of [{ authorId: CAT }, { categoryIds: [POST] }, { relatedPostIds: [CAT] }]) {
    const r = await call({ action: 'save', post: { ...post, ...salah } });
    assert.equal(r.status, 422, JSON.stringify(salah));
  }
  assert.deepEqual(mutations, []);
  assert.equal((await call({ action: 'save', post: { ...post, authorId: AUTHOR, categoryIds: [CAT], relatedPostIds: [POST] } })).status, 200);
});

test('rujukan berawalan jenis tidak menambah kueri', async () => {
  await call({ action: 'save', post: { ...post, authorId: AUTHOR } });
  assert.equal(queries.some((q) => q.includes('$ids')), false);
});
