/**
 * Nama berkas salinan ikon dari alamat gambar asli: ".../vault-img/1034" menjadi "1034".
 * Null bila polanya lain (gambar asli tetap dipakai).
 * @param {string | null | undefined} url
 * @returns {string | null}
 */
export const kunciIkon = (url) => {
  const m = /^https:\/\/[^/?#]+\/(?:api\/vault-img\/(\d{1,12})|catalog-logos\/([a-z0-9-]{1,60})\.\w{3,4}|storage\/manual-catalog-images\/([a-f0-9]{16})[a-f0-9]*(?:\.\w{3,4})?)$/.exec(url ?? '');
  if (!m) return null;
  return m[1] ?? (m[2] ? `logo-${m[2]}` : `manual-${m[3]}`);
};
