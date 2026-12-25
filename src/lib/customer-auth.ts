// Autentikasi customer untuk Live Chat (/chat) dan toko (/topup). Berjalan di browser.
//
// Terpisah dari admin-auth.ts: memakai instance Supabase sendiri dengan
// storageKey berbeda ('vanillate-chat-auth') supaya sesi login Google customer
// TIDAK bentrok dengan sesi admin. detectSessionInUrl aktif agar redirect OAuth
// Google otomatis diproses. Hanya anon key yang dipakai — data dijaga RLS.
//
// Login Google punya dua jalur:
//   1. Tombol resmi Google (Google Identity Services) bila PUBLIC_GOOGLE_CLIENT_ID
//      diisi. Popup berjalan dari domain situs ini, jadi layar "Pilih akun" Google
//      menampilkan vanillate.id (atau "Vanillate Studio" setelah verifikasi brand),
//      bukan <project>.supabase.co. ID token lalu ditukar lewat signInWithIdToken.
//   2. Redirect OAuth Supabase (signInWithOAuth) sebagai fallback.

import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import {
  hasGoogleButton, renderGoogleButtonFor, setupGoogleLoginFor,
  type GoogleLoginOpts, type GoogleResult,
} from './google-button';

const SUPABASE_URL = import.meta.env.PUBLIC_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.PUBLIC_SUPABASE_ANON_KEY as string | undefined;

export const isChatConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export { hasGoogleButton };

let client: SupabaseClient | null = null;

/** Klien Supabase khusus customer chat (singleton). Null bila env kosong. */
export function getChatSupabase(): SupabaseClient | null {
  if (!isChatConfigured) return null;
  if (!client) {
    client = createClient(SUPABASE_URL!, SUPABASE_ANON_KEY!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        storageKey: 'vanillate-chat-auth',
      },
    });
  }
  return client;
}

/** Mulai login Google. Setelah sukses, Google mengarahkan kembali ke redirectTo. */
export async function signInWithGoogle(redirectTo: string): Promise<{ ok: boolean; error?: string }> {
  const supabase = getChatSupabase();
  if (!supabase) return { ok: false, error: 'Koneksi ke Supabase belum dikonfigurasi.' };
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo },
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Tombol resmi Google untuk sesi customer (chat dan toko). Lihat google-button.ts. */
export function renderGoogleButton(
  container: HTMLElement,
  onResult: (res: GoogleResult) => void,
): Promise<boolean> {
  return renderGoogleButtonFor(getChatSupabase(), container, onResult);
}

/** Tombol resmi Google dengan tombol lama sebagai cadangan, untuk sesi customer. */
export function setupGoogleLogin(o: Omit<GoogleLoginOpts, 'supabase'>): Promise<void> {
  return setupGoogleLoginFor({ ...o, supabase: getChatSupabase() });
}

/** User customer yang sedang login, atau null. */
export async function getCustomer(): Promise<User | null> {
  const supabase = getChatSupabase();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user ?? null;
}

export async function signOut(): Promise<void> {
  const supabase = getChatSupabase();
  if (supabase) await supabase.auth.signOut();
}
