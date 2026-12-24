// /dashboard/server/?id=<guildId>#share-server — tab 📣 Share Server.
//
// Website TIDAK menyimpan konfigurasi Share Server. Status & riwayat dibaca
// dari share_guild_state (diterbitkan bot) lewat RPC share_dashboard_get;
// setiap aksi dikirim sebagai permintaan (RPC share_request_submit) yang
// dijalankan bot (src/social/share/service.js, satu pintu aksi Share Server), setelah
// izin Manage Server user diperiksa ulang di Discord. Hasilnya tampil di sini.
// Acuan: docs/DASHBOARD-SERVER.md › Share Server.

import { DashboardError, getShare, submitShareRequest } from './api';
import { channelOptions, describeError, CHANNEL_TYPE, type Snapshot } from './model';
import {
  AUDIT_LABEL,
  buildSavePayload,
  buildShowcasePayload,
  formatDuration,
  INCIDENT_LABEL,
  isStale,
  pendingRequest,
  REQUEST_LABEL,
  SHOWCASE_STATUS_META,
  showcaseLocked,
  showcaseOf,
  STATUS_META,
  INVITE_SOURCE_LABEL,
  type ShareDashboard,
  type ShareDraft,
  type ShareState,
  type ShowcaseAction,
} from './share-model';
import { createPoller } from './polling';
import { BTN_PRIMARY, BTN_SECONDARY, CARD, esc, icon, pill, spinner, toast } from './ui';

// Polling hemat (polling.ts): cepat hanya selama ada permintaan yang ditunggu
// atau Pesan Uji berjalan, selain itu mundur bertahap. Tab browser tersembunyi
// atau tab Share Server ditutup = nol permintaan.
const FAST_MS = 3000;
const SLOW_STEPS_MS = [20_000, 40_000, 80_000, 160_000, 300_000];
/** Membuka ulang tab ini dalam rentang ini memakai data yang sudah ada. */
const REOPEN_TTL_MS = 20_000;

const SELECT =
  'mt-1 min-h-[44px] w-full rounded-xl border border-ink-900/15 bg-white px-3 py-2 text-sm dark:border-cream-100/15 dark:bg-ink-900';

function fmtTime(ms: number | string | null | undefined): string {
  const t = typeof ms === 'string' ? Date.parse(ms) : Number(ms);
  if (!Number.isFinite(t) || !t) return 'belum ada';
  return new Date(t).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }) + ' WIB';
}

export interface ShareController {
  html(snapshot: Snapshot | null): string;
  activate(): void;
  deactivate(): void;
  onClick(btn: HTMLElement): boolean;
  onInput(el: HTMLElement): boolean;
  onSubmit(form: HTMLFormElement): boolean;
  /** Gambar ulang yang tertunda selama user mengetik di formulir. */
  flush(): void;
}

export function createShareController(guildId: string, rerender: () => void, root: HTMLElement): ShareController {
  let dash: ShareDashboard | null = null;
  let error: string | null = null;
  let loading = false;
  let active = false;
  let loadedAt = 0;
  let draft: ShareDraft = {};
  let busy = false;
  let lastSig = '';
  let deferred = false;
  let watched: number | null = null; // id permintaan yang ditunggu hasilnya

  const st = (): ShareState | null => dash?.state ?? null;

  function sig(): string {
    return JSON.stringify({ dash, error });
  }

  function editing(): boolean {
    const a = document.activeElement as HTMLElement | null;
    return Boolean(a && root.contains(a) && a.closest('[data-share-form]') && /INPUT|TEXTAREA|SELECT/.test(a.tagName));
  }

  function maybeRender(): void {
    const s = sig();
    if (s === lastSig) return;
    lastSig = s;
    if (editing()) { deferred = true; return; }
    rerender();
  }

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    try {
      dash = await getShare(guildId);
      loadedAt = Date.now();
      error = null;
      const w = watched !== null ? dash.requests.find((r) => r.id === watched) : null;
      if (w && (w.status === 'done' || w.status === 'error')) {
        watched = null;
        const msg = w.result?.message ?? w.error ?? (w.status === 'done' ? 'Selesai.' : 'Gagal.');
        toast(msg.replace(/\*\*/g, '').split('\n')[0].slice(0, 200), w.status === 'done' ? 'success' : 'danger', 7000);
        if (w.status === 'done') draft = {};
      }
    } catch (err) {
      error = describeError(err instanceof DashboardError ? err.code : 'NETWORK');
    } finally {
      loading = false;
    }
    maybeRender();
  }

  const waitingResult = () => Boolean(pendingRequest(dash?.requests) || st()?.test);
  const poller = createPoller({
    run: async () => {
      const before = sig();
      await load();
      return sig() !== before;
    },
    mode: () => (waitingResult() ? 'fast' : 'slow'),
    delay: (quiet) => (waitingResult() ? FAST_MS : SLOW_STEPS_MS[Math.min(quiet, SLOW_STEPS_MS.length - 1)]),
  });

  async function send(type: string, payload: Record<string, unknown> = {}): Promise<void> {
    if (busy) return;
    busy = true;
    rerender();
    try {
      const r = await submitShareRequest(guildId, type, payload);
      watched = r.id;
      toast(type === 'activate' || type === 'test'
        ? 'Permintaan dikirim. Bot menjalankan Pesan Uji (±1 menit)…'
        : 'Permintaan dikirim ke bot…', 'info');
      await load();
    } catch (err) {
      const code = err instanceof DashboardError ? err.code : 'NETWORK';
      toast(code === 'TOO_MANY_REQUESTS' ? 'Masih ada permintaan yang diproses. Tunggu sebentar.' : describeError(code), 'danger');
    } finally {
      busy = false;
      rerender();
      poller.kick(FAST_MS);
    }
  }

  // ─── HTML ────────────────────────────────────────────────────────────────

  function channelSelect(name: string, snapshot: Snapshot | null, current: string | null | undefined, placeholder: string): string {
    const opts = channelOptions(snapshot, { key: name, label: name, channel_types: [CHANNEL_TYPE.TEXT, CHANNEL_TYPE.ANNOUNCEMENT] });
    const val = (draft as Record<string, string | undefined>)[name] ?? current ?? '';
    return `<select data-share-field="${name}" data-focus="share-${name}" class="${SELECT}">
      <option value="">${esc(placeholder)}</option>
      ${opts.map((o) => `<option value="${esc(o.id)}" ${o.id === val ? 'selected' : ''}>#${esc(o.name)}${o.category ? ` (${esc(o.category)})` : ''}</option>`).join('')}
    </select>`;
  }

  // ─── 🌐 Tampil di website (Showcase Server) ───────────────────────────────
  // Berdiri sendiri dari Share Server: tampil di sini walau Share Server belum
  // pernah diatur atau belum dibuka. Status & teks penjelasan dari bot.

  const INVITE_LINK = /^https:\/\/discord\.gg\/[A-Za-z0-9-]{2,32}$/;

  function showcaseCard(s: ShareState | null): string {
    const { sc, known } = showcaseOf(s);
    const meta = SHOWCASE_STATUS_META[sc.status];
    const locked = showcaseLocked(sc);
    const dis = busy || Boolean(pendingRequest(dash?.requests)) || !dash?.bot_online;
    const inv = sc.invite;
    const linkOk = inv.url && INVITE_LINK.test(inv.url);
    const autoDis = dis || !sc.autoInvite.possible;
    return `
      <div class="${CARD} p-5" data-showcase-card>
        <div class="flex flex-wrap items-center gap-3">
          <h2 class="flex items-center gap-2 font-display text-lg font-semibold">${icon('globe', 'h-5 w-5 text-amber-600')} Tampil di website</h2>
          ${pill(meta.label, meta.tone)}
        </div>
        <p class="mt-2 text-sm text-ink-600 dark:text-cream-300">Bawaannya, server ini tampil di daftar server pengguna Vanillate.ID di halaman produk Vanillate.ID di vanillate.id, dan halaman itu dapat ditemukan lewat mesin pencarian. Yang tampil hanya nama server, ikon, dan perkiraan jumlah member. Matikan kapan saja bila tidak ingin tampil.</p>
        <p class="mt-3 text-sm text-ink-700 dark:text-cream-200">${esc(sc.statusText)}${sc.status === 'REVIEW' ? ' <a class="underline" href="/discord/bantuan/">Buka Pusat Bantuan</a>.' : ''}</p>
        ${known ? '' : '<p class="mt-2 text-xs text-ink-500">Status rinci belum diterbitkan bot. Segarkan halaman ini beberapa saat lagi.</p>'}
        ${locked ? `<div class="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">${icon('lock', 'mr-1 inline h-4 w-4')} Pengaturan ini terkunci selama status di atas berlaku, karena ditentukan di luar pilihan admin server.</div>` : ''}
        <div class="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" data-share-action="showcase_toggle" class="${sc.enabled ? BTN_SECONDARY : BTN_PRIMARY}" ${dis || locked ? 'disabled' : ''}>${sc.enabled ? 'Matikan tampilan' : 'Nyalakan tampilan'}</button>
          <span class="text-xs text-ink-500">Perubahan masuk ke daftar dalam beberapa menit. Halaman website dibangun ulang tiap hari, jadi server bisa masih terlihat sampai satu hari setelah dimatikan.</span>
        </div>

        <form data-share-form data-showcase-form class="mt-6 space-y-3 border-t border-ink-900/10 pt-5 dark:border-cream-100/10" novalidate>
          <h3 class="text-sm font-semibold">Tombol Gabung (opsional)</h3>
          <p class="text-xs text-ink-500">Tanpa link, server tetap tampil tanpa tombol Gabung. Server yang punya vanity URL atau terdaftar di Discord Discovery mendapat tombol Gabung otomatis. Link yang kedaluwarsa atau terhapus di Discord diganti bot dengan link permanen baru, tetapi link yang masih berlaku tidak pernah diganti. Bot memantau link dan memeriksanya berkala.</p>
          ${inv.paused ? `<div class="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">${icon('lock', 'mr-1 inline h-4 w-4')} Undangan server sedang dijeda di pengaturan Discord, jadi tombol Gabung tidak tampil.</div>` : ''}
          ${!inv.url && inv.optedOut ? '<p class="text-xs text-ink-500">Kamu menghapus link sebelumnya, jadi bot tidak membuat link otomatis. Pasang link baru atau buat otomatis untuk menampilkan tombol Gabung lagi.</p>' : ''}
          ${inv.url ? `<p class="text-sm">Link saat ini: ${linkOk ? `<a class="underline break-all" href="${esc(inv.url)}" target="_blank" rel="nofollow noopener noreferrer">${esc(inv.url)}</a>` : esc(inv.url)}
            ${pill(inv.status === 'ACTIVE' ? 'Terverifikasi' : 'Perlu diperbarui', inv.status === 'ACTIVE' ? 'success' : 'warning')}
            <span class="text-xs text-ink-500">${esc(inv.method ? INVITE_SOURCE_LABEL[inv.method] ?? '' : '')}${inv.checkedAt ? ` · dicek ${esc(fmtTime(inv.checkedAt))}` : ''}</span></p>` : '<p class="text-sm text-ink-500">Belum ada link undangan.</p>'}
          ${inv.status === 'NEEDS_UPDATE' && inv.note ? `<div class="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">${esc(inv.note)}</div>` : ''}
          <div class="flex flex-wrap items-start gap-2">
            <input type="url" data-share-field="showcaseInviteUrl" data-focus="showcase-inviteUrl" placeholder="https://discord.gg/kodekamu" value="${esc(draft.showcaseInviteUrl ?? '')}" class="${SELECT} min-w-[16rem] flex-1" />
            <button type="submit" class="${BTN_PRIMARY}" ${dis ? 'disabled' : ''}>Simpan link</button>
          </div>
          <span class="block text-xs text-ink-500">Hanya https://discord.gg/… atau https://discord.com/invite/…, permanen, mengarah ke server ini.</span>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-share-action="showcase_invite_auto" class="${BTN_SECONDARY}" ${autoDis ? 'disabled' : ''}>Buat link otomatis${sc.autoInvite.possible && sc.autoInvite.channelName ? ` di #${esc(sc.autoInvite.channelName)}` : ''}</button>
            ${inv.url ? `<button type="button" data-share-action="showcase_recheck" class="${BTN_SECONDARY}" ${dis ? 'disabled' : ''}>${icon('refresh-cw')} Cek ulang link</button>
            <button type="button" data-share-action="showcase_invite_clear" class="${BTN_SECONDARY}" ${dis ? 'disabled' : ''}>Hapus link</button>` : ''}
          </div>
          ${!sc.autoInvite.possible && sc.autoInvite.lockedNote ? `<div class="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">${icon('lock', 'mr-1 inline h-4 w-4')} ${esc(sc.autoInvite.lockedNote)}</div>` : ''}
        </form>
      </div>`;
  }

  function statusCard(s: ShareState): string {
    const meta = STATUS_META[s.status] ?? STATUS_META.OFF;
    const now = Date.now();
    const q: string[] = [];
    if (s.enabled) {
      q.push(`<li>Vote terbuka: <strong>${s.votes}</strong>${s.reductionMs ? ` · potongan masa tunggu ${esc(formatDuration(s.reductionMs))}` : ''}</li>`);
      if (s.cooldownEndsAt > now) q.push(`<li>Bisa antre lagi: ${esc(fmtTime(s.cooldownEndsAt))}</li>`);
      if (s.queue) q.push(`<li>Posisi antrean <strong>#${s.queue.position}</strong> dari ${s.queue.total} · perkiraan tayang ${esc(fmtTime(s.queue.estimateAt))}</li>`);
      if (s.lastBroadcastAt) q.push(`<li>Tayang terakhir: ${esc(fmtTime(s.lastBroadcastAt))}</li>`);
      q.push(`<li>Iklan diterima yang terhapus &lt; ${s.rules.GUARD_HOURS ?? 24} jam minggu ini: <strong>${s.violations.count}/${s.violations.quota}</strong> (reset ${esc(fmtTime(s.violations.resetAt))})</li>`);
    }
    const incidents = s.incidents.map((i) => `<li>${pill(INCIDENT_LABEL[i.type] ?? i.type, i.type === 'hold' ? 'danger' : 'warning')}
      <span class="ml-2 text-xs text-ink-500">${esc(fmtTime(i.firstAt))}${i.respondedAt ? ' · dikonfirmasi' : ''}</span>
      ${i.alertError ? `<p class="mt-1 text-xs text-red-600 dark:text-red-300">${esc(i.alertError)}</p>` : ''}</li>`);
    return `
      <div class="${CARD} p-5">
        <div class="flex flex-wrap items-center gap-3">
          <h2 class="flex items-center gap-2 font-display text-lg font-semibold">${icon('radio', 'h-5 w-5 text-amber-600')} Share Server</h2>
          ${pill(meta.label, meta.tone)}
          ${s.test ? `<span class="inline-flex items-center gap-2 text-xs text-ink-500">${spinner()} Pesan Uji berjalan…</span>` : ''}
        </div>
        <p class="mt-2 text-sm text-ink-700 dark:text-cream-200">${esc(s.statusLabel)}</p>
        ${s.hold ? `<p class="mt-2 text-sm text-red-700 dark:text-red-300">${s.hold.reason === 'cms'
          ? `Ditahan Tim Vanillate${s.hold.note ? `: ${esc(s.hold.note)}` : ''}. Hubungi Tim Support untuk banding.`
          : `Terlalu banyak iklan terhapus minggu ini. Perbaiki bot anti-link / AutoMod lalu kirim Pesan Uji (${s.recover.used}/${s.recover.max} minggu ini), atau hubungi Tim Support.`}</p>` : ''}
        <div class="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <h3 class="text-xs font-semibold uppercase tracking-wide text-ink-500">Syarat aktivasi</h3>
            <ul class="mt-2 space-y-1 text-sm">${s.checklist.map((c) => `<li class="flex items-start gap-2">${c.ok ? icon('circle-check', 'mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400') : '<span class="mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 border-ink-300 dark:border-cream-100/30" aria-hidden="true"></span>'}<span>${esc(c.label)}</span></li>`).join('')}</ul>
          </div>
          ${q.length ? `<div><h3 class="text-xs font-semibold uppercase tracking-wide text-ink-500">Antrean & masa jaga</h3><ul class="mt-2 space-y-1 text-sm">${q.join('')}</ul></div>` : ''}
        </div>
        ${incidents.length ? `<div class="mt-4"><h3 class="text-xs font-semibold uppercase tracking-wide text-ink-500">Insiden terbuka</h3><ul class="mt-2 space-y-2 text-sm">${incidents.join('')}</ul></div>` : ''}
        ${s.lastTest ? `<p class="mt-3 text-xs text-ink-500">Pesan Uji terakhir: ${esc(s.lastTest.status === 'PASSED' ? 'lolos' : s.lastTest.status === 'RUNNING' ? 'berjalan' : 'gagal')} · ${esc(fmtTime(s.lastTest.at))}</p>` : ''}
        <div class="mt-5 flex flex-wrap gap-2">${actionsHtml(s)}</div>
      </div>`;
  }

  function actionsHtml(s: ShareState): string {
    const dis = busy || Boolean(pendingRequest(dash?.requests)) || Boolean(s.test) || !dash?.bot_online;
    const b: string[] = [];
    if (s.enabled) b.push(`<button type="button" data-share-action="deactivate" class="${BTN_SECONDARY}" ${dis ? 'disabled' : ''}>Nonaktifkan</button>`);
    else b.push(`<button type="button" data-share-action="activate" class="${BTN_PRIMARY}" ${dis || !s.feature ? 'disabled' : ''}>${icon('circle-check')} Aktifkan</button>`);
    if (s.hold?.reason === 'violations') b.push(`<button type="button" data-share-action="test" class="${BTN_PRIMARY}" ${dis ? 'disabled' : ''}>Kirim Pesan Uji</button>`);
    if (s.config?.inviteUrl) b.push(`<button type="button" data-share-action="recheck_invite" class="${BTN_SECONDARY}" ${dis ? 'disabled' : ''}>${icon('refresh-cw')} Cek Ulang Link</button>`);
    if (s.incidents.some((i) => !i.respondedAt)) b.push(`<button type="button" data-share-action="ack" class="${BTN_SECONDARY}" ${dis ? 'disabled' : ''}>Konfirmasi Alert</button>`);
    return b.join('');
  }

  function formHtml(s: ShareState, snapshot: Snapshot | null): string {
    const c = s.config;
    const max = s.rules.DESCRIPTION_MAX ?? 200;
    const desc = draft.description ?? c?.description ?? '';
    const mode = draft.inviteMode ?? (c?.inviteMethod === 'auto' ? 'auto' : 'manual');
    const dis = busy || Boolean(pendingRequest(dash?.requests)) || !dash?.bot_online;
    return `
      <form data-share-form class="${CARD} mt-6 space-y-5 p-5" novalidate>
        <h2 class="font-display text-lg font-semibold">Pengaturan</h2>
        <p class="text-sm text-ink-600 dark:text-cream-300">Channel wajib <strong>publik</strong> (@everyone bisa melihat). Bot memeriksa izin & keadaan channel di Discord sebelum menyimpan. Saat aktif, channel penerima baru harus lolos Pesan Uji.</p>
        <div class="grid gap-4 md:grid-cols-2">
          <label class="block text-sm font-medium">Channel dashboard vote
            ${channelSelect('voteChannelId', snapshot, c?.voteChannelId, 'Pilih channel…')}
            <span class="mt-1 block text-xs font-normal text-ink-500">Panel vote di-pin bot untuk semua member.</span></label>
          <label class="block text-sm font-medium">Channel penerima promosi (wajib)
            ${channelSelect('promoChannelId', snapshot, c?.promoChannelId, 'Pilih channel…')}
            <span class="mt-1 block text-xs font-normal text-ink-500">Iklan server peserta lain masuk ke sini. Boleh sama dengan channel vote.</span></label>
          <label class="block text-sm font-medium">Kategori komunitas
            <select data-share-field="category" data-focus="share-category" class="${SELECT}">
              <option value="">Pilih kategori…</option>
              ${s.categories.map((k) => `<option value="${esc(k.key)}" ${(draft.category ?? c?.category) === k.key ? 'selected' : ''}>${esc(`${k.emoji} ${k.label}`)}</option>`).join('')}
            </select></label>
          <label class="block text-sm font-medium md:col-span-2">Deskripsi singkat
            <textarea data-share-field="description" data-focus="share-description" rows="3" maxlength="${max}" class="${SELECT}">${esc(desc)}</textarea>
            <span class="mt-1 block text-xs font-normal text-ink-500">${desc.length}/${max} karakter · tanpa tautan, mention, atau @everyone/@here.</span></label>
        </div>
        <fieldset class="space-y-2">
          <legend class="text-sm font-medium">Link undangan ${c?.inviteUrl ? `saat ini ${esc(c.inviteUrl)} ${pill(c.inviteStatus === 'ACTIVE' ? 'Terverifikasi' : 'Perlu diperbarui', c.inviteStatus === 'ACTIVE' ? 'success' : 'warning')}` : ''}</legend>
          <label class="mr-4 text-sm"><input type="radio" name="inviteMode" value="manual" data-share-field="inviteMode" ${mode === 'manual' ? 'checked' : ''}/> Manual</label>
          <label class="text-sm"><input type="radio" name="inviteMode" value="auto" data-share-field="inviteMode" ${mode === 'auto' ? 'checked' : ''}/> Buat otomatis</label>
          ${mode === 'manual'
            ? `<input type="url" data-share-field="inviteUrl" data-focus="share-inviteUrl" placeholder="https://discord.gg/kodekamu" value="${esc(draft.inviteUrl ?? '')}" class="${SELECT}" />
               <span class="block text-xs text-ink-500">Hanya https://discord.gg/… atau https://discord.com/invite/…, permanen, mengarah ke server ini.</span>`
            : `${channelSelect('inviteAutoChannelId', snapshot, null, 'Channel tujuan undangan…')}
               <span class="block text-xs text-ink-500">Bot membuat undangan tanpa batas pakai & tanpa kedaluwarsa (butuh izin Create Invite).</span>`}
        </fieldset>
        <div class="flex justify-end"><button type="submit" class="${BTN_PRIMARY}" ${dis ? 'disabled' : ''}>${busy ? spinner() : ''} Simpan</button></div>
      </form>`;
  }

  function historyHtml(s: ShareState): string {
    const reqs = (dash?.requests ?? []).slice(0, 8).map((r) => `<li class="flex flex-wrap gap-2">
      ${pill(REQUEST_LABEL[r.type] ?? r.type, r.status === 'done' ? 'success' : r.status === 'error' ? 'danger' : 'info')}
      <span class="text-xs text-ink-500">${esc(fmtTime(r.created_at))}${r.actor_name ? ` · ${esc(r.actor_name)}` : ''}</span>
      ${r.result?.message || r.error ? `<span class="w-full text-xs text-ink-600 dark:text-cream-300">${esc((r.result?.message ?? r.error ?? '').replace(/\*\*/g, ''))}</span>` : ''}</li>`);
    const bc = s.broadcasts.map((b) => `<li>${esc(fmtTime(b.createdAt))}: ${b.sent} terkirim · ${b.failed + b.skipped + b.blocked} gagal/dilewati · ${b.removed} dihapus${b.pending ? ` · ${b.pending} antre` : ''}</li>`);
    const audit = s.audit.slice(0, 10).map((a) => `<li>${esc(fmtTime(a.at))}: ${esc(AUDIT_LABEL[a.action] ?? a.action)}${a.detail ? ` <span class="text-ink-500">(${esc(a.detail)})</span>` : ''}</li>`);
    const block = (title: string, items: string[], empty: string) => `<div><h3 class="text-xs font-semibold uppercase tracking-wide text-ink-500">${title}</h3>
      <ul class="mt-2 space-y-1 text-sm">${items.length ? items.join('') : `<li class="text-ink-500">${empty}</li>`}</ul></div>`;
    return `<div class="${CARD} mt-6 grid gap-5 p-5 md:grid-cols-2">
      ${block('Permintaan dari dashboard', reqs, 'Belum ada.')}
      ${block('Broadcast server ini', bc, 'Belum pernah tayang.')}
      ${block('Riwayat', audit, 'Belum ada.')}
    </div>`;
  }

  function html(snapshot: Snapshot | null): string {
    if (!dash && !error) {
      if (!loading) void load();
      return `<div class="py-10 text-center text-sm text-ink-500">${spinner()} Memuat Share Server…</div>`;
    }
    if (error && !dash) return `<div class="${CARD} p-6 text-sm">${esc(error)}</div>`;
    const s = st();
    const offline = !dash?.bot_online;
    const intro = `<p class="max-w-3xl text-sm text-ink-600 dark:text-cream-300">Ajak member baru dari server lain: promosi server ini disebarkan bot ke channel promosi server peserta Share Server. Makin banyak member yang vote Vanillate.ID di Top.gg, makin cepat giliran promosimu tiba. Sifatnya timbal balik. Server ini juga menerima promosi dari peserta lain, dan iklan yang diterima wajib bertahan 24 jam.</p>`;
    const warn = [
      offline ? 'Bot sedang offline. Perubahan baru diproses saat bot kembali.' : null,
      dash && isStale(dash.updated_at) && dash.state ? 'Status dari bot belum diperbarui beberapa saat.' : null,
      s && !s.feature ? 'Share Server belum dibuka oleh Tim Vanillate. Pengaturan bisa disiapkan lebih dulu.' : null,
    ].filter(Boolean).map((w) => `<p class="mt-3 rounded-xl bg-amber-500/10 px-4 py-2 text-sm text-amber-800 dark:text-amber-300">${esc(w!)}</p>`).join('');
    if (!s) {
      return `<div class="mb-6">${showcaseCard(null)}</div>${intro}${warn}<div class="${CARD} mt-6 p-6 text-sm">Server ini belum pernah mengatur Share Server. ${dash?.bot_online ? 'Isi pengaturan di bawah untuk memulai.' : ''}</div>
        ${emptyForm(snapshot)}`;
    }
    return `<div class="mb-6">${showcaseCard(s)}</div>${intro}${warn}<div class="mt-6">${statusCard(s)}</div>${formHtml(s, snapshot)}${historyHtml(s)}`;
  }

  function emptyForm(snapshot: Snapshot | null): string {
    const blank: ShareState = {
      guildId, feature: true, configured: false, enabled: false, status: 'OFF', statusLabel: 'Nonaktif', receiving: false,
      botPresent: true, config: null, checklist: [], votes: 0, reductionMs: 0, cooldownEndsAt: 0, lastBroadcastAt: null,
      queue: null, hold: null, disabled: null, violations: { week: '', count: 0, quota: 5, resetAt: 0 }, recover: { used: 0, max: 3 },
      incidents: [], test: null, lastTest: null, rules: {}, categories: DEFAULT_CATEGORIES, broadcasts: [], received: [], history: [], audit: [],
    };
    return formHtml(blank, snapshot);
  }

  return {
    html,
    activate() {
      if (active) return;
      active = true;
      // Bolak-balik tab dalam waktu singkat memakai data yang sudah dimuat.
      if (Date.now() - loadedAt > REOPEN_TTL_MS) void load();
      poller.start();
    },
    deactivate() {
      active = false;
      poller.stop();
    },
    onClick(btn) {
      const a = btn.dataset.shareAction;
      if (!a) return false;
      if (a.startsWith('showcase_')) {
        const action = a.slice('showcase_'.length) as ShowcaseAction;
        const { sc } = showcaseOf(st());
        if (action === 'toggle' && sc.enabled && !confirm('Matikan tampilan di website? Server ini hilang dari daftar server pengguna Vanillate.ID pada pembaruan berikutnya.')) return true;
        if (action === 'invite_clear' && !confirm('Hapus link undangan? Server tetap tampil, tetapi tanpa tombol Gabung.')) return true;
        const { payload, error: err } = buildShowcasePayload(action, sc, draft);
        if (err) { toast(err, 'danger'); return true; }
        void send('save', payload);
        return true;
      }
      if (a === 'deactivate' && !confirm('Nonaktifkan Share Server? Server ini berhenti menerima iklan & keluar dari antrean. Profil & link tetap tersimpan.')) return true;
      void send(a);
      return true;
    },
    onInput(el) {
      const f = el.dataset.shareField as keyof ShareDraft | undefined;
      if (!f) return false;
      const v = (el as HTMLInputElement).value;
      (draft as Record<string, string>)[f] = v;
      if (f === 'inviteMode') rerender();
      if (f === 'description') {
        const hint = el.parentElement?.querySelector('span');
        if (hint) hint.textContent = `${v.length}/${st()?.rules.DESCRIPTION_MAX ?? 200} karakter · tanpa tautan, mention, atau @everyone/@here.`;
      }
      return true;
    },
    onSubmit(form) {
      if (!form.matches('[data-share-form]')) return false;
      if (form.matches('[data-showcase-form]')) {
        const { payload, error: err } = buildShowcasePayload('invite_save', showcaseOf(st()).sc, draft);
        if (err) toast(err, 'danger'); else void send('save', payload);
        return true;
      }
      const { payload, errors } = buildSavePayload(draft, st()?.config ?? null, st()?.rules.DESCRIPTION_MAX ?? 200);
      if (errors.length) { toast(errors[0], 'danger'); return true; }
      if (!Object.keys(payload).length) { toast('Tidak ada yang berubah.', 'info'); return true; }
      void send('save', payload);
      return true;
    },
    flush() {
      if (deferred && !editing()) {
        deferred = false;
        rerender();
      }
    },
  };
}

const DEFAULT_CATEGORIES = [
  { key: 'gaming', label: 'Gaming', emoji: '🎮' },
  { key: 'anime', label: 'Anime & Manga', emoji: '🌸' },
  { key: 'musik', label: 'Musik', emoji: '🎵' },
  { key: 'nongkrong', label: 'Nongkrong / Chill', emoji: '☕' },
  { key: 'edukasi', label: 'Edukasi', emoji: '📚' },
  { key: 'kreatif', label: 'Kreatif & Seni', emoji: '🎨' },
  { key: 'teknologi', label: 'Teknologi', emoji: '💻' },
  { key: 'roleplay', label: 'Roleplay', emoji: '🎭' },
  { key: 'lainnya', label: 'Lainnya', emoji: '✨' },
];
