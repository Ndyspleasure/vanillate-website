// 🚩 Laporan kata-kata 💌 (Social Monitor › Laporan Kata-Kata) — model murni.
//
// Bot: src/social/streak/reports.js + src/cms/handlers/social.js di repo bot
// (`social.kata.reports`, `social.kata.report.decide`, `social.kata.sanctions`,
// `social.kata.sanction.revoke`). Validasi akhir selalu di bot; fungsi di sini
// hanya umpan balik form dan menyusun payload dengan nama field yang SAMA
// persis dengan `decisionOf()` di bot. Tanpa import supaya bisa dites Node.

/** Batas yang sama dengan bot (sanctions.MAX_DAYS, progress.RULES.SHIELDS_PER_WEEK). */
export const BATAS = { maxDays: 365, shieldsPerWeek: 2, noteMax: 500 } as const;

export type DecisionForm = {
  entryId: number;
  decision: 'tolak' | 'tindak' | '';
  note: string;
  kirim: boolean;
  kirimDays: string;
  pelindung: boolean;
  pelindungAmount: string;
  pelindungDays: string;
  ban: boolean;
  notify: boolean;
};

export type DecisionPayload = {
  entryId: number;
  decision: 'tolak' | 'tindak';
  note: string;
  kirim: boolean;
  kirimDays: number;
  pelindung: boolean;
  pelindungAmount: number;
  pelindungDays: number;
  ban: boolean;
  notify: boolean;
};

function bulat(teks: string, min: number, max: number): number | null {
  const t = String(teks ?? '').trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

/** Periksa form keputusan → payload untuk `social.kata.report.decide`. */
export function checkDecision(f: DecisionForm): { ok: true; payload: DecisionPayload } | { ok: false; error: string } {
  if (!Number.isInteger(f.entryId) || f.entryId < 1) return { ok: false, error: 'ID tulisan tidak valid.' };
  if (f.decision !== 'tolak' && f.decision !== 'tindak') return { ok: false, error: 'Pilih keputusan: tolak atau tindak.' };
  const note = String(f.note ?? '').trim();
  if (note.length > BATAS.noteMax) return { ok: false, error: `Catatan maksimal ${BATAS.noteMax} karakter.` };
  const tindak = f.decision === 'tindak';
  const kirimDays = tindak && f.kirim ? bulat(f.kirimDays, 0, BATAS.maxDays) : 0;
  if (kirimDays === null) return { ok: false, error: `Lama pembatasan kiriman harus 0 sampai ${BATAS.maxDays} hari (0 = permanen).` };
  const pelindungAmount = tindak && f.pelindung ? bulat(f.pelindungAmount, 1, BATAS.shieldsPerWeek) : 1;
  if (pelindungAmount === null) return { ok: false, error: `Pengurangan pelindung harus 1 sampai ${BATAS.shieldsPerWeek} per minggu.` };
  const pelindungDays = tindak && f.pelindung ? bulat(f.pelindungDays, 0, BATAS.maxDays) : 0;
  if (pelindungDays === null) return { ok: false, error: `Lama pengurangan pelindung harus 0 sampai ${BATAS.maxDays} hari (0 = permanen).` };
  const payload: DecisionPayload = {
    entryId: f.entryId,
    decision: f.decision,
    note,
    kirim: tindak && f.kirim,
    kirimDays,
    pelindung: tindak && f.pelindung,
    pelindungAmount,
    pelindungDays,
    ban: tindak && f.ban,
    notify: tindak && f.notify,
  };
  if (tindak && !payload.kirim && !payload.pelindung && !payload.ban && !payload.notify) {
    return { ok: false, error: 'Pilih minimal satu tindakan, atau centang "Beri tahu penulis" untuk peringatan saja.' };
  }
  return { ok: true, payload };
}

/** Kalimat konfirmasi sebelum dikirim (tanpa tanda pisah). */
export function decisionSummary(p: DecisionPayload): string {
  if (p.decision === 'tolak') return 'Tolak laporan ini tanpa tindakan ke penulis.';
  const lama = (d: number) => (d > 0 ? `${d} hari` : 'permanen');
  const out: string[] = [];
  if (p.kirim) out.push(`tulisannya tidak dibagikan (${lama(p.kirimDays)})`);
  if (p.pelindung) out.push(`jatah pelindung dikurangi ${p.pelindungAmount} per minggu (${lama(p.pelindungDays)})`);
  if (p.ban) out.push('ban dari bot');
  if (p.notify) out.push(out.length ? 'penulis diberi tahu lewat DM' : 'peringatan lewat DM');
  return `Tindak penulis: ${out.join(', ')}.`;
}

const JENIS: Record<string, string> = {
  kirim: '🚫 Tulisan tidak dibagikan',
  pelindung: '🛡️ Jatah pelindung dikurangi',
  ban: '⛔ Ban dari bot',
};

/** Label satu sanksi aktif. `now` dalam ms. */
export function sanctionLabel(s: { kind: string; amount?: number; until?: number | null }, now = Date.now()): string {
  const dasar = JENIS[s.kind] ?? s.kind;
  const jumlah = s.kind === 'pelindung' && s.amount ? ` ${s.amount}/minggu` : '';
  if (s.until == null) return `${dasar}${jumlah}, permanen`;
  const sisa = Math.max(0, Math.ceil((s.until - now) / 86_400_000));
  return `${dasar}${jumlah}, sisa ${sisa} hari`;
}

export const STATUS_LAPORAN: Record<string, string> = {
  open: 'Menunggu ditinjau',
  actioned: 'Ditindak',
  dismissed: 'Ditolak',
};
