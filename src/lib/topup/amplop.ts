// Isi akun di antrean perintah selalu tersandi (ECDH P-256, HKDF-SHA256, AES-GCM).
// Pasangan `eragim/amplop.js` di repo bot, kecocokannya dijaga tes. Kunci halaman hanya hidup selama
// halaman terbuka, jadi isi yang tersisa di database CMS tidak bisa dibaca lagi sesudahnya.

const KURVA = { name: 'ECDH', namedCurve: 'P-256' };
export interface KunciHalaman { rahasia: CryptoKey; publik: string }

function b64(x: ArrayBuffer | Uint8Array): string {
  const b = x instanceof Uint8Array ? x : new Uint8Array(x);
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const dari = (x: string) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export async function buatKunci(): Promise<KunciHalaman> {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(KURVA, false, ['deriveBits']) as CryptoKeyPair;
  return { rahasia: privateKey, publik: b64(await crypto.subtle.exportKey('raw', publicKey)) };
}

async function kunciBersama(milikku: KunciHalaman, lawan: string, konteks: string): Promise<CryptoKey> {
  const publik = await crypto.subtle.importKey('raw', dari(lawan), KURVA, false, []);
  const bahan = await crypto.subtle.importKey('raw', await crypto.subtle.deriveBits({ name: 'ECDH', public: publik }, milikku.rahasia, 256), 'HKDF', false, ['deriveKey']);
  const salt = dari([milikku.publik, lawan].sort().join(''));
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode(`stok-akun:${konteks}`) }, bahan, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function tutup(milikku: KunciHalaman, lawan: string, konteks: string, isi: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await kunciBersama(milikku, lawan, konteks);
  return `${b64(iv)}.${b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(isi))))}`;
}

export async function buka<T>(milikku: KunciHalaman, lawan: string, konteks: string, amplop: string): Promise<T> {
  const [iv, isi] = amplop.split('.');
  const k = await kunciBersama(milikku, lawan, konteks);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: dari(iv) }, k, dari(isi ?? '')))) as T;
}
