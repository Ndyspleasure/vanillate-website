// ════════════════════════════════════════════════════════════════════════════
//  Edge Function: topup-jobs — pelaksana antrean tugas admin katalog.
//  Deploy dengan verify_jwt = false: dipanggil database (pg_net, trigger
//  topup_admin_jobs_dispatch), bukan browser. Autentikasinya header
//  x-jobs-secret yang dibandingkan waktu-tetap dengan secret TOPUP_JOBS_SECRET
//  (salinannya di Vault: topup_jobs_secret). Tanpa secret, fungsi menolak semua.
//
//  Badan permintaan hanya { job: <id> }. Isi tugas dibaca dari database dan
//  diambil sekali (topup_job_claim), jadi panggilan ganda atau palsu tidak
//  menjalankan tugas dua kali dan tidak bisa membawa perintah sendiri.
//  Acuan: docs/TOPUP-KATALOG-BESAR.md §4.
// ════════════════════════════════════════════════════════════════════════════

import { json, readEnv } from '../_shared/topup/env.ts';
import { createIO } from '../_shared/topup/service.ts';
import { runJob, type Job } from '../_shared/topup/jobs.ts';

const env = readEnv();
const io = createIO(env);
const SECRET = (Deno.env.get('TOPUP_JOBS_SECRET') ?? '').trim();

function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

async function execute(id: number): Promise<void> {
  const job: Job | null = await io.rpc('topup_job_claim', { p_id: id });
  if (!job?.id) return;
  const out = await runJob(io, job);
  let result = out.result ?? null;
  let ok = out.ok;
  let error = out.ok ? null : out.error ?? 'gagal';
  if (out.ok && out.next) {
    try {
      // null = tugas induk dibatalkan: rantai berhenti dengan sengaja.
      const nextId = await io.rpc('topup_job_enqueue', { p_parent: job.id, p_type: out.next.type, p_params: out.next.params });
      result = { ...(result as object ?? {}), next_job: nextId };
    } catch (e) {
      // Langkah berikut gagal diantrekan: tandai gagal supaya rantai yang
      // terputus terlihat dan bisa diulang dari CMS (langkah ini idempoten).
      ok = false;
      error = `Langkah berikut gagal diantrekan: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
    }
  }
  await io.rpc('topup_job_finish', { p_id: job.id, p_ok: ok, p_result: result, p_error: error });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
  if (!env.serviceKey || SECRET.length < 32) return json(503, { error: 'NOT_CONFIGURED' });
  if (!safeEqual(req.headers.get('x-jobs-secret') ?? '', SECRET)) return json(401, { error: 'UNAUTHORIZED' });
  const body = await req.json().catch(() => null);
  const id = Number(body?.job);
  if (!Number.isSafeInteger(id) || id <= 0) return json(400, { error: 'BAD_JOB' });
  // pg_net menunggu paling lama 5 detik; tugas berjalan di latar dan
  // hasilnya ditulis ke baris tugas, bukan ke jawaban HTTP ini.
  const work = execute(id).catch(async (e) => {
    await io.rpc('topup_job_finish', { p_id: id, p_ok: false, p_result: null, p_error: String(e?.message ?? e).slice(0, 300) }).catch(() => {});
  });
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(work); else await work;
  return json(202, { ok: true, job: id });
});
