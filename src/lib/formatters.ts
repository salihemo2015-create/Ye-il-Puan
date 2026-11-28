import type { MaterialType } from '../types';

export function formatIstanbulDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatIstanbulDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatNumberTR(value: number, maxDecimals = 2): string {
  return new Intl.NumberFormat('tr-TR', {
    maximumFractionDigits: maxDecimals,
  }).format(value);
}

export function formatWeight(grams: number): string {
  if (grams >= 1000) {
    return `${formatNumberTR(grams / 1000, 2)} kg`;
  }
  return `${formatNumberTR(grams, 0)} g`;
}

export function formatCo2e(grams: number | null | undefined): string {
  if (grams == null) return 'Katsayı tanımsız';
  if (grams >= 1000) {
    return `${formatNumberTR(grams / 1000, 2)} kg CO₂e`;
  }
  return `${formatNumberTR(grams, 1)} g CO₂e`;
}

export function materialLabel(material: MaterialType | 'any' | 'other' | 'uncertain'): string {
  switch (material) {
    case 'pet':
      return 'PET Şişe';
    case 'glass':
      return 'Cam';
    case 'metal':
      return 'Metal Kutu';
    case 'any':
      return 'Tüm Malzemeler';
    case 'other':
      return 'Uygun Değil';
    case 'uncertain':
      return 'Belirsiz';
  }
}

export function materialColor(material: MaterialType): string {
  switch (material) {
    case 'pet':
      return '#347FCB';
    case 'glass':
      return '#1A9B8A';
    case 'metal':
      return '#77838D';
  }
}

export function remainingTimeLabel(endsAtIso: string): string {
  const diffMs = new Date(endsAtIso).getTime() - Date.now();
  if (diffMs <= 0) return 'Süre doldu';
  const days = Math.floor(diffMs / 86400_000);
  const hours = Math.floor((diffMs % 86400_000) / 3600_000);
  if (days > 0) return `${days} gün ${hours} saat kaldı`;
  const mins = Math.max(1, Math.floor((diffMs % 3600_000) / 60_000));
  return `${hours} saat ${mins} dk kaldı`;
}

export function rfidStatusLabel(status: string): string {
  switch (status) {
    case 'approved':
      return 'Onaylı';
    case 'pending':
      return 'Onay Bekliyor';
    case 'rejected':
      return 'Reddedildi';
    case 'revoked':
      return 'İptal Edildi';
    default:
      return status;
  }
}
