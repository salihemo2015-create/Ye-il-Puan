import React, { useEffect, useState } from 'react';
import { Award, Plus } from 'lucide-react';
import { BadgeIcon } from '../../components/BadgeIcon';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import type { BadgeItem } from '../../types';

const RULE_LABELS: Record<BadgeItem['rule_type'], string> = {
  total_items: 'Toplam Atık Adedi',
  pet_items: 'PET Şişe Adedi',
  glass_items: 'Cam Atık Adedi',
  metal_items: 'Metal Kutu Adedi',
  distinct_days: 'Farklı Aktif Gün Sayısı',
  class_goal: 'Sınıf Hedefi Tamamlama',
};

const ICON_OPTIONS = [
  { key: 'sprout', label: 'Filiz' },
  { key: 'leaf', label: 'Yaprak' },
  { key: 'award', label: 'Madalya' },
  { key: 'sparkles', label: 'Parıltı' },
  { key: 'droplets', label: 'Damla' },
  { key: 'shield', label: 'Kalkan' },
  { key: 'calendar', label: 'Takvim' },
  { key: 'trophy', label: 'Kupa' },
];

export const AdminBadges: React.FC = () => {
  const [badges, setBadges] = useState<BadgeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [iconKey, setIconKey] = useState('award');
  const [ruleType, setRuleType] = useState<BadgeItem['rule_type']>('total_items');
  const [threshold, setThreshold] = useState(15);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .get<{ badges: BadgeItem[] }>('/api/admin/badges')
      .then((res) => setBadges(res.badges))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Rozetler yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfoMsg(null);
    try {
      await api.post('/api/admin/badges', {
        slug: slug.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_'),
        title: title.trim(),
        description: description.trim(),
        icon_key: iconKey,
        rule_type: ruleType,
        threshold,
        is_active: true,
      });
      setSlug('');
      setTitle('');
      setDescription('');
      setInfoMsg('Yeni rozet kuralı eklendi.');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Rozet eklenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (badge: BadgeItem) => {
    setError(null);
    try {
      await api.patch(`/api/admin/badges/${badge.id}`, { is_active: !badge.is_active });
      setInfoMsg(`${badge.title} ${!badge.is_active ? 'aktif' : 'pasif'} yapıldı.`);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Rozet güncellenemedi.');
    }
  };

  const handleUpdateThreshold = async (badge: BadgeItem, nextVal: number) => {
    if (!Number.isFinite(nextVal) || nextVal < 1) return;
    setError(null);
    try {
      await api.patch(`/api/admin/badges/${badge.id}`, { threshold: Math.round(nextVal) });
      setInfoMsg(`${badge.title} eşiği ${Math.round(nextVal)} olarak güncellendi.`);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Eşik güncellenemedi.');
    }
  };

  if (loading) return <LoadingSkeleton rows={3} />;

  return (
    <div className="space-y-6 animate-page-enter">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#19372A]">Rozet Kuralları</h1>
        <p className="text-sm text-[#718277] mt-0.5">
          Öğrencilerin geri dönüşüm başarısına göre otomatik kazanacağı rozet eşiklerini yönetin.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {infoMsg && (
        <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 text-sm text-[#19372A]">
          {infoMsg}
        </div>
      )}

      {/* Yeni Rozet Oluştur */}
      <form
        onSubmit={handleCreate}
        className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4"
      >
        <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
          <Plus className="w-4 h-4 text-[#178653]" /> Yeni Rozet Tanımla
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label htmlFor="badge-slug" className="block text-xs font-semibold mb-1">
              Kısa Kod (Slug)
            </label>
            <input
              id="badge-slug"
              type="text"
              required
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="orn_pet_uzmani"
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label htmlFor="badge-title" className="block text-xs font-semibold mb-1">
              Rozet Başlığı
            </label>
            <input
              id="badge-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="PET Koruyucusu"
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            />
          </div>
          <div>
            <label htmlFor="badge-icon" className="block text-xs font-semibold mb-1">
              Vektör Simge
            </label>
            <select
              id="badge-icon"
              value={iconKey}
              onChange={(e) => setIconKey(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            >
              {ICON_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="badge-rule" className="block text-xs font-semibold mb-1">
              Kural Türü
            </label>
            <select
              id="badge-rule"
              value={ruleType}
              onChange={(e) => setRuleType(e.target.value as BadgeItem['rule_type'])}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            >
              {Object.entries(RULE_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="badge-threshold" className="block text-xs font-semibold mb-1">
              Eşik Değer
            </label>
            <input
              id="badge-threshold"
              type="number"
              min={1}
              max={10000}
              required
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="badge-desc" className="block text-xs font-semibold mb-1">
              Açıklama
            </label>
            <input
              id="badge-desc"
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="15 adet PET şişe ayrıştırıldığında kazanılır."
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-xs font-semibold disabled:opacity-60"
        >
          Rozeti Kaydet
        </button>
      </form>

      {/* Mevcut Rozetler */}
      {badges.length === 0 ? (
        <EmptyState title="Henüz rozet tanımlı değil" description="Yukarıdaki formdan rozet kuralları ekleyebilirsiniz." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {badges.map((b) => (
            <div
              key={b.id}
              className={`bg-white border border-[#DCE7DE] rounded-2xl p-5 flex items-start justify-between gap-4 ${
                !b.is_active ? 'opacity-65' : ''
              }`}
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <BadgeIcon iconKey={b.icon_key} earned={b.is_active} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-display font-bold text-sm text-[#19372A]">{b.title}</h3>
                    <span className="text-[11px] font-mono-tabular text-[#718277]">{b.slug}</span>
                  </div>
                  <p className="text-xs text-[#718277] mt-1">{b.description}</p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F5F8F5] border border-[#DCE7DE] text-[#19372A]">
                      <Award className="w-3 h-3 text-[#178653]" />
                      {RULE_LABELS[b.rule_type]}
                    </span>
                    <label className="inline-flex items-center gap-1.5 text-[#718277]">
                      Eşik:
                      <input
                        type="number"
                        min={1}
                        aria-label={`${b.title} eşik`}
                        defaultValue={b.threshold}
                        onBlur={(e) => {
                          const v = Number(e.target.value);
                          if (v !== b.threshold) handleUpdateThreshold(b, v);
                        }}
                        className="w-20 px-2 py-1 rounded-lg border border-[#DCE7DE] bg-[#F5F8F5] text-xs tabular-nums text-[#19372A]"
                      />
                    </label>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleToggleActive(b)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 border ${
                  b.is_active
                    ? 'border-[#DCE7DE] text-[#19372A] hover:bg-[#F5F8F5]'
                    : 'bg-[#E8F5EC] border-[#29B56F]/40 text-[#123E2C]'
                }`}
              >
                {b.is_active ? 'Pasife Al' : 'Aktifleştir'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
