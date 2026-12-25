// Tombol resmi "Sign in with Google" (Google Identity Services), dipakai bersama
// oleh Live Chat, toko, dan Portal Penulis Blog. Klien Supabase diberikan oleh
// pemanggil karena tiap area memakai sesi (storageKey) sendiri.
//
// Popup berjalan dari domain situs ini, jadi layar "Pilih akun" menampilkan
// vanillate.id, bukan <project>.supabase.co. Butuh PUBLIC_GOOGLE_CLIENT_ID dan
// origin situs terdaftar di Google Cloud (docs/ADMIN-CMS.md §3).

import type { SupabaseClient } from '@supabase/supabase-js';

const GOOGLE_CLIENT_ID = import.meta.env.PUBLIC_GOOGLE_CLIENT_ID as string | undefined;

/** Tombol resmi Google dipakai bila client ID-nya diisi. */
export const hasGoogleButton = Boolean(GOOGLE_CLIENT_ID);

export interface GoogleResult { ok: boolean; error?: string }

const GSI_SRC = 'https://accounts.google.com/gsi/client';

interface GsiApi {
  initialize(config: {
    client_id: string;
    callback: (res: { credential?: string }) => void;
    nonce?: string;
    ux_mode?: 'popup' | 'redirect';
    auto_select?: boolean;
    itp_support?: boolean;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

function gsi(): GsiApi | undefined {
  return (window as unknown as { google?: { accounts?: { id?: GsiApi } } }).google?.accounts?.id;
}

let gsiLoading: Promise<GsiApi | null> | null = null;

/**
 * Muat skrip Google Identity Services sekali saja. Null bila gagal dimuat atau
 * tidak selesai dalam 8 detik (mis. diblokir ekstensi / jaringan lambat).
 */
function loadGsi(): Promise<GsiApi | null> {
  if (gsi()) return Promise.resolve(gsi()!);
  gsiLoading ??= new Promise((resolve) => {
    const fail = () => {
      gsiLoading = null;
      resolve(null);
    };
    const timer = setTimeout(fail, 8000);
    const script = document.createElement('script');
    script.src = GSI_SRC;
    script.async = true;
    script.onload = () => {
      clearTimeout(timer);
      resolve(gsi() ?? null);
    };
    script.onerror = () => {
      clearTimeout(timer);
      fail();
    };
    document.head.appendChild(script);
  });
  return gsiLoading;
}

/**
 * Nonce acak: versi mentah untuk Supabase, hash SHA-256 (hex) untuk Google.
 * Supabase meng-hash nonce mentah lalu mencocokkannya dengan klaim di ID token.
 */
async function makeNonce(): Promise<{ raw: string; hashed: string }> {
  const raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  const hashed = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return { raw, hashed };
}

/**
 * Render tombol resmi "Sign in with Google" ke `container`. Setelah user memilih
 * akun, ID token ditukar menjadi sesi Supabase lalu `onResult` dipanggil.
 * @returns false bila client ID kosong atau skrip Google gagal dimuat — pemanggil
 *   sebaiknya menampilkan tombol fallback (redirect OAuth).
 */
export async function renderGoogleButtonFor(
  supabase: SupabaseClient | null,
  container: HTMLElement,
  onResult: (res: GoogleResult) => void,
): Promise<boolean> {
  if (!supabase || !GOOGLE_CLIENT_ID) return false;
  const google = await loadGsi();
  if (!google) return false;

  // Nonce sekali pakai: tiap percobaan login memakai nonce & tombol yang baru.
  const setup = async () => {
    const nonce = await makeNonce();
    google.initialize({
      client_id: GOOGLE_CLIENT_ID,
      nonce: nonce.hashed,
      ux_mode: 'popup',
      auto_select: false,
      itp_support: true,
      callback: async ({ credential }) => {
        if (!credential) {
          onResult({ ok: false, error: 'Login Google dibatalkan. Coba lagi.' });
          return;
        }
        const { error } = await supabase.auth.signInWithIdToken({
          provider: 'google',
          token: credential,
          nonce: nonce.raw,
        });
        if (error) await setup();
        onResult(error ? { ok: false, error: error.message } : { ok: true });
      },
    });
    container.innerHTML = '';
    google.renderButton(container, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      shape: 'pill',
      text: 'signin_with',
      logo_alignment: 'left',
      locale: 'id',
    });
  };
  try {
    await setup();
    return true;
  } catch {
    // Mis. crypto.subtle tidak tersedia (halaman non-HTTPS) → pakai fallback.
    container.innerHTML = '';
    return false;
  }
}

export interface GoogleLoginOpts {
  supabase: SupabaseClient | null;
  /** Wadah kosong untuk tombol resmi (class "hidden" di awal). */
  holder: HTMLElement;
  /** Tombol lama (redirect OAuth), tampil hanya bila tombol resmi gagal dimuat. */
  fallback: HTMLElement;
  onSuccess: () => void | Promise<void>;
  onError: (message: string) => void;
}

/** Pasang tombol resmi; bila tidak tersedia, tombol cadangan tetap dipakai. */
export async function setupGoogleLoginFor(o: GoogleLoginOpts): Promise<void> {
  if (!hasGoogleButton || !o.supabase) return;
  o.fallback.classList.add('hidden');
  o.holder.classList.remove('hidden');
  const rendered = await renderGoogleButtonFor(o.supabase, o.holder, (res) => {
    if (res.ok) void o.onSuccess();
    else o.onError(res.error ?? 'Gagal masuk. Coba lagi.');
  });
  if (rendered) return;
  o.holder.classList.add('hidden');
  o.fallback.classList.remove('hidden');
}
