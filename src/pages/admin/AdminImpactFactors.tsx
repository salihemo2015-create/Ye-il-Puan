import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, FlaskConical, Plus, ShieldAlert } from 'lucide-react';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatNumberTR, materialLabel } from '../../lib/formatters';
import type { ImpactFactor, MaterialType } from '../../types';

export const AdminImpactFactors: React.FC = () => {
  const [factors, setFactors] = useState<ImpactFactor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [material, setMaterial] = useState<MaterialType>('pet');
  const [kgCo2ePerKg, setKgCo2ePerKg] = useState(1.1);
  const [virginVal, setVirginVal] = useState<string>('2.15');
  const [recycledVal, setRecycledVal] = useState<string>('1.05');
  const [sourceTitle, setSourceTitle] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [year, setYear] = useState(2024);
  const [region, setRegion] = useState('AB / Birleşik Krallık LCA Referansı');
  const [methodology, setMethodology] = useState('');
  const [notes, setNotes] = useState('');
  const [isApproved, setIsApproved] = useState(true);
  const [isActive, setIsActive] = useState(false);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .get<{ factors: ImpactFactor[] }>('/api/admin/impact-factors')
      .then((res) => setFactors(res.factors))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Katsayılar yüklenemedi.'))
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
      await api.post('/api/admin/impact-factors', {
        material,
        kg_co2e_per_kg: kgCo2ePerKg,
        virgin_kg_co2e_per_kg: virginVal.trim() === '' ? null : Number(virginVal),
        recycled_process_kg_co2e_per_kg: recycledVal.trim() === '' ? null : Number(recycledVal),
        source_title: sourceTitle.trim(),
        source_url: sourceUrl.trim(),
        year,
        region: region.trim(),
        methodology: methodology.trim(),
        notes: notes.trim(),
        is_approved: isApproved,
        is_active: isApproved && isActive,
      });
      setSourceTitle('');
      setSourceUrl('');
      setMethodology('');
      setNotes('');
      setInfoMsg('Yeni CO₂e emisyon katsayısı kaydedildi.');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Katsayı kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (f: ImpactFactor, field: 'is_approved' | 'is_active') => {
    setError(null);
    try {
      const nextVal = !f[field];
      const payload =
        field === 'is_approved'
          ? { is_approved: nextVal, is_active: nextVal ? f.is_active : false }
          : { is_active: nextVal };
      await api.patch(`/api/admin/impact-factors/${f.id}`, payload);
      setInfoMsg(`${materialLabel(f.material)} katsayısı güncellendi.`);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Katsayı güncellenemedi.');
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-6 animate-page-enter">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#19372A]">
          Bilimsel Karbon Emisyon Katsayıları (CO₂e)
        </h1>
        <p className="text-sm text-[#718277] mt-0.5">
          Öğrenci Karbon Laboratuvarı yalnızca burada kaynak gösterilerek yönetici tarafından onaylanmış aktif
          katsayıları kullanır.
        </p>
      </div>

      <div className="p-4 rounded-2xl bg-[#E8F5EC] border border-[#29B56F]/30 flex items-start gap-3 text-xs text-[#19372A]">
        <ShieldAlert className="w-4 h-4 text-[#178653] shrink-0 mt-0.5" />
        <span>
          Bilimsel dürüstlük kuralı: Kaynak başlığı, URL, yıl, bölge ve metodoloji bilgisi olmadan hiçbir katsayı
          etkinleştirilemez. Bir malzeme için aktif ve onaylı katsayı yoksa CO₂e tahmini üretilmez.
        </span>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {infoMsg && (
        <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 text-sm text-[#19372A]">
          {infoMsg}
        </div>
      )}

      {/* Yeni Katsayı Ekle */}
      <form
        onSubmit={handleCreate}
        className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4"
      >
        <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
          <Plus className="w-4 h-4 text-[#178653]" /> Kaynaklı Emisyon Katsayısı Ekle
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="cf-mat" className="block text-xs font-semibold mb-1">
              Malzeme
            </label>
            <select
              id="cf-mat"
              value={material}
              onChange={(e) => setMaterial(e.target.value as MaterialType)}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            >
              <option value="pet">PET Şişe</option>
              <option value="glass">Cam</option>
              <option value="metal">Metal Kutu</option>
            </select>
          </div>
          <div>
            <label htmlFor="cf-val" className="block text-xs font-semibold mb-1">
              Net Kaçınılan (kg CO₂e / kg)
            </label>
            <input
              id="cf-val"
              type="number"
              step="0.001"
              min={0}
              max={100}
              required
              value={kgCo2ePerKg}
              onChange={(e) => setKgCo2ePerKg(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="cf-virgin" className="block text-xs font-semibold mb-1">
              Birincil Üretim (kg CO₂e / kg)
            </label>
            <input
              id="cf-virgin"
              type="number"
              step="0.001"
              min={0}
              value={virginVal}
              onChange={(e) => setVirginVal(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="cf-recycled" className="block text-xs font-semibold mb-1">
              Geri Dönüşüm Süreci (kg CO₂e / kg)
            </label>
            <input
              id="cf-recycled"
              type="number"
              step="0.001"
              min={0}
              value={recycledVal}
              onChange={(e) => setRecycledVal(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="cf-source" className="block text-xs font-semibold mb-1">
              Kaynak Kurum / Yayın Başlığı
            </label>
            <input
              id="cf-source"
              type="text"
              required
              value={sourceTitle}
              onChange={(e) => setSourceTitle(e.target.value)}
              placeholder="Örn. UK DESNZ / DEFRA Greenhouse Gas Conversion Factors"
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="cf-url" className="block text-xs font-semibold mb-1">
              Kaynak URL
            </label>
            <input
              id="cf-url"
              type="url"
              required
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              placeholder="https://www.gov.uk/..."
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            />
          </div>
          <div>
            <label htmlFor="cf-year" className="block text-xs font-semibold mb-1">
              Yayın Yılı
            </label>
            <input
              id="cf-year"
              type="number"
              min={2000}
              max={2100}
              required
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="cf-region" className="block text-xs font-semibold mb-1">
              Bölge / Kapsam
            </label>
            <input
              id="cf-region"
              type="text"
              required
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="cf-method" className="block text-xs font-semibold mb-1">
              Metodoloji Açıklaması
            </label>
            <input
              id="cf-method"
              type="text"
              required
              value={methodology}
              onChange={(e) => setMethodology(e.target.value)}
              placeholder="Cradle-to-gate net ikame yaklaşımı"
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            />
          </div>
        </div>
        <div>
          <label htmlFor="cf-notes" className="block text-xs font-semibold mb-1">
            Sınırlılık ve Notlar
          </label>
          <input
            id="cf-notes"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Türkiye elektrik şebekesi ve yerel toplama mesafesi farklılık gösterebilir."
            className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
          />
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="inline-flex items-center gap-2 font-semibold text-[#19372A]">
            <input
              type="checkbox"
              checked={isApproved}
              onChange={(e) => setIsApproved(e.target.checked)}
              className="rounded"
            />
            Yönetici onaylı olarak işaretle
          </label>
          <label className="inline-flex items-center gap-2 font-semibold text-[#19372A]">
            <input
              type="checkbox"
              disabled={!isApproved}
              checked={isApproved && isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded"
            />
            Bu malzeme için aktif katsayı yap
          </label>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-xs font-semibold disabled:opacity-60"
        >
          Katsayıyı Kaydet
        </button>
      </form>

      {/* Mevcut Katsayılar */}
      {factors.length === 0 ? (
        <EmptyState
          title="Kayıtlı emisyon katsayısı yok"
          description="Karbon Laboratuvarı hesaplamaları için onaylı kaynaklı katsayı ekleyin."
        />
      ) : (
        <div className="space-y-3">
          {factors.map((f) => (
            <div
              key={f.id}
              className="bg-white border border-[#DCE7DE] rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <FlaskConical className="w-4 h-4 text-[#178653]" />
                  <span className="font-display font-bold text-base text-[#19372A]">
                    {materialLabel(f.material)}
                  </span>
                  <span className="font-mono-tabular text-sm font-bold text-[#178653]">
                    {formatNumberTR(f.kg_co2e_per_kg, 3)} kg CO₂e / kg
                  </span>
                  {f.is_active && f.is_approved && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#E8F5EC] text-[#178653] text-xs font-semibold">
                      <CheckCircle2 className="w-3 h-3" /> Aktif Model
                    </span>
                  )}
                  {!f.is_approved && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#E9A23B]/15 text-[#B47412] text-xs font-semibold">
                      Onay Bekliyor
                    </span>
                  )}
                </div>

                <div className="text-xs text-[#19372A] font-medium">
                  {f.source_title} ({f.year}) · {f.region}
                </div>
                <div className="text-xs text-[#718277]">Metodoloji: {f.methodology}</div>
                {f.notes && <div className="text-xs text-[#718277]">Not: {f.notes}</div>}
                <a
                  href={f.source_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#178653] hover:underline"
                >
                  Bilimsel Kaynağı İncele <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleToggle(f, 'is_approved')}
                  className="px-3 py-2 rounded-xl border border-[#DCE7DE] text-xs font-semibold text-[#19372A]"
                >
                  {f.is_approved ? 'Onayı Kaldır' : 'Onayla'}
                </button>
                <button
                  type="button"
                  disabled={!f.is_approved && !f.is_active}
                  onClick={() => handleToggle(f, 'is_active')}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold disabled:opacity-50 ${
                    f.is_active
                      ? 'bg-[#123E2C] text-white'
                      : 'bg-[#E8F5EC] text-[#123E2C] hover:bg-[#DCE7DE]'
                  }`}
                >
                  {f.is_active ? 'Aktiflikten Çıkar' : 'Aktif Yap'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
