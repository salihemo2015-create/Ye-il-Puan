import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Save, ShieldCheck } from 'lucide-react';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatIstanbulDateTime } from '../../lib/formatters';
import type { AuditLogItem, DeviceConfig } from '../../types';

export const AdminReportsSettings: React.FC = () => {
  const [config, setConfig] = useState<DeviceConfig | null>(null);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      api.get<{ config: DeviceConfig }>('/api/admin/device-config'),
      api.get<{ logs: AuditLogItem[] }>('/api/admin/audit-logs'),
    ])
      .then(([cfg, lg]) => {
        setConfig(cfg.config);
        setLogs(lg.logs);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Rapor ve ayarlar yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    setError(null);
    setInfoMsg(null);
    try {
      const res = await api.patch<{ config: DeviceConfig }>('/api/admin/device-config', {
        confidence_threshold: config.confidence_threshold,
        pet_weight_g: config.pet_weight_g,
        glass_weight_g: config.glass_weight_g,
        metal_weight_g: config.metal_weight_g,
        pet_points: config.pet_points,
        glass_points: config.glass_points,
        metal_points: config.metal_points,
      });
      setConfig(res.config);
      setInfoMsg('Puan, tahmini ağırlık ve Gemini güven eşiği ayarları kaydedildi.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kurallar kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !config) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-6 animate-page-enter">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#19372A]">
          Raporlar, Puan Kuralları ve Denetim Günlüğü
        </h1>
        <p className="text-sm text-[#718277] mt-0.5">
          Malzeme başına tahmini birim ağırlık, puan değerleri, Gemini % güven eşiği ve CSV/JSON dışa aktarım.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {infoMsg && (
        <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 text-sm text-[#19372A]">
          {infoMsg}
        </div>
      )}

      {/* Puan & Ağırlık Kuralları */}
      <form
        onSubmit={handleSaveRules}
        className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4"
      >
        <h2 className="font-display text-base font-bold text-[#19372A]">
          Güven Eşiği, Parça Ağırlığı ve Puan Değerleri
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="rl-conf" className="block text-xs font-semibold mb-1">
              Gemini Minimum Güven Eşiği (%)
            </label>
            <input
              id="rl-conf"
              type="number"
              min={50}
              max={99}
              required
              value={config.confidence_threshold}
              onChange={(e) => setConfig({ ...config, confidence_threshold: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="rl-pet-pts" className="block text-xs font-semibold mb-1">
              PET Puanı (adet)
            </label>
            <input
              id="rl-pet-pts"
              type="number"
              min={0}
              required
              value={config.pet_points}
              onChange={(e) => setConfig({ ...config, pet_points: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="rl-glass-pts" className="block text-xs font-semibold mb-1">
              Cam Puanı (adet)
            </label>
            <input
              id="rl-glass-pts"
              type="number"
              min={0}
              required
              value={config.glass_points}
              onChange={(e) => setConfig({ ...config, glass_points: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="rl-metal-pts" className="block text-xs font-semibold mb-1">
              Metal Puanı (adet)
            </label>
            <input
              id="rl-metal-pts"
              type="number"
              min={0}
              required
              value={config.metal_points}
              onChange={(e) => setConfig({ ...config, metal_points: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="rl-pet-g" className="block text-xs font-semibold mb-1">
              PET Tahmini Birim Ağırlık (g)
            </label>
            <input
              id="rl-pet-g"
              type="number"
              step="0.5"
              min={1}
              required
              value={config.pet_weight_g}
              onChange={(e) => setConfig({ ...config, pet_weight_g: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="rl-glass-g" className="block text-xs font-semibold mb-1">
              Cam Tahmini Birim Ağırlık (g)
            </label>
            <input
              id="rl-glass-g"
              type="number"
              step="0.5"
              min={1}
              required
              value={config.glass_weight_g}
              onChange={(e) => setConfig({ ...config, glass_weight_g: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="rl-metal-g" className="block text-xs font-semibold mb-1">
              Metal Tahmini Birim Ağırlık (g)
            </label>
            <input
              id="rl-metal-g"
              type="number"
              step="0.5"
              min={1}
              required
              value={config.metal_weight_g}
              onChange={(e) => setConfig({ ...config, metal_weight_g: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-xs font-semibold disabled:opacity-60"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? 'Kaydediliyor...' : 'Kuralları Kaydet'}
        </button>
      </form>

      {/* Dışa Aktarım */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#178653]" /> Veri Dışa Aktarımı
          </h2>
          <p className="text-xs text-[#718277] mt-0.5">
            Tüm doğrulanan geri dönüşüm olaylarını Europe/Istanbul saat dilimiyle UTF-8 CSV veya JSON olarak indirin.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/admin/export?format=csv"
            download="yesil-puan-rapor.csv"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E8F5EC] hover:bg-[#DCE7DE] text-[#123E2C] text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" /> CSV İndir
          </a>
          <a
            href="/api/admin/export?format=json"
            download="yesil-puan-rapor.json"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#DCE7DE] text-[#19372A] text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" /> JSON İndir
          </a>
        </div>
      </section>

      {/* Denetim Günlüğü */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#178653]" /> Yönetici Denetim Kayıtları ({logs.length})
        </h2>
        {logs.length === 0 ? (
          <EmptyState
            title="Henüz denetim kaydı yok"
            description="Yönetici tarafından yapılan onay, ayar değişikliği ve puan düzeltmeleri burada görünür."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#DCE7DE] text-[#718277]">
                  <th className="py-2 pr-3 font-medium">Tarih</th>
                  <th className="py-2 pr-3 font-medium">Yetkili</th>
                  <th className="py-2 pr-3 font-medium">İşlem</th>
                  <th className="py-2 pr-3 font-medium">Kayıt Türü</th>
                  <th className="py-2 font-medium">Detay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7DE]/60">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-3 text-[#718277] tabular-nums whitespace-nowrap">
                      {formatIstanbulDateTime(log.created_at)}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-[#19372A]">{log.actor}</td>
                    <td className="py-2.5 pr-3 font-mono-tabular font-semibold text-[#178653]">{log.action}</td>
                    <td className="py-2.5 pr-3 text-[#718277]">{log.entity_type}</td>
                    <td className="py-2.5 font-mono-tabular text-[#718277] break-all">
                      {JSON.stringify(log.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
