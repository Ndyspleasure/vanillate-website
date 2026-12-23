export function rupiah(n: number | null | undefined): string {
  return `Rp${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;
}
