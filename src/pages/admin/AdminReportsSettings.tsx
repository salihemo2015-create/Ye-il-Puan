import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatIstanbulDateTime } from '../../lib/formatters';
import type { AuditLogItem, AuthDiagnosticsReport, DeviceConfig } from '../../types';

const STATUS_BADGE: Record<'green' | 'yellow' | 'red', string> = {
  green: 'bg-[#E8F5EC] text-[#123E2C] border-[#29B56F]/40',
  yellow: 'bg-[#E9A23B]/15 text-[#7A4D0B] border-[#E9A23B]/40',
  red: 'bg-[#D95757]/12 text-[#8F2424] border-[#D95757]/35',
};

const OPERATION_LABELS: Record<string, string> = {
  register: 'Kayıt',
  login: 'Giriş',
  resend_confirmation: 'Doğrulama Yeniden Gönderimi',
  reset_password: 'Şifre Sıfırlama',
};

export const AdminReportsSettings: React.FC = () => {
  const [config, setConfig] = useState<DeviceConfig | null>(null);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [diagnostics, setDiagnostics] = useState<AuthDiagnosticsReport | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetPanelOpen, setResetPanelOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [deleteCatalogAndClasses, setDeleteCatalogAndClasses] = useState(false);
  const [resettingDb, setResettingDb] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const loadDiagnostics = async () => {
    setDiagLoading(true);
    try {
      const diag = await api.get<AuthDiagnosticsReport>('/api/admin/diagnostics/auth');
      setDiagnostics(diag);
    } catch {
      // keep existing diagnostics if refresh fails transiently
    } finally {
      setDiagLoading(false);
    }
  };

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      api.get<{ config: DeviceConfig }>('/api/admin/device-config'),
      api.get<{ logs: AuditLogItem[] }>('/api/admin/audit-logs'),
      api.get<AuthDiagnosticsReport>('/api/admin/diagnostics/auth').catch(() => null),
    ])
      .then(([cfg, lg, diag]) => {
        setConfig(cfg.config);
        setLogs(lg.logs);
        if (diag) setDiagnostics(diag);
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

  const handleResetDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resettingDb) return;
    if (resetConfirmText.trim() !== 'SIFIRLA') {
      setError('Onaylamak için kutuya SIFIRLA yazmalısınız.');
      return;
    }
    setResettingDb(true);
    setError(null);
    setInfoMsg(null);
    try {
      const res = await api.post<{
        ok: boolean;
        message: string;
        summary: {
          deletedAuthUsers: number;
          deletedProfiles: number;
          deletedCards: number;
          deletedEvents: number;
        };
      }>('/api/admin/database/reset', {
        confirmText: resetConfirmText.trim(),
        deleteCatalogAndClasses,
      });
      setResetPanelOpen(false);
      setResetConfirmText('');
      setDeleteCatalogAndClasses(false);
      setInfoMsg(
        `${res.message} (Silinen hesap: ${res.summary.deletedProfiles}, Auth: ${res.summary.deletedAuthUsers}, RFID kartı: ${res.summary.deletedCards}, Atık işlemi: ${res.summary.deletedEvents})`
      );
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Veritabanı sıfırlanamadı.');
    } finally {
      setResettingDb(false);
    }
  };

  if (loading || !config) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-6 animate-page-enter">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#19372A]">
          Raporlar, Puan Kuralları ve Sistem Tanılaması
        </h1>
        <p className="text-sm text-[#718277] mt-0.5">
          Supabase Auth ve veritabanı sağlık durumu, malzeme kuralları, denetim günlüğü ve CSV/JSON dışa aktarım.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {infoMsg && (
        <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 text-sm text-[#19372A]">
          {infoMsg}
        </div>
      )}

      {/* Kimlik Doğrulama & Supabase Tanılama Paneli */}
      {diagnostics && (
        <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#178653]" />
                Kimlik Doğrulama ve Supabase Tanılaması
              </h2>
              <p className="text-xs text-[#718277] mt-0.5">
                Son kontrol: {formatIstanbulDateTime(diagnostics.checkedAt)} · Mod:{' '}
                <span className="font-mono-tabular font-semibold text-[#19372A]">
                  {diagnostics.storageMode}
                </span>
                {diagnostics.appOriginConfigured ? ' · APP_ORIGIN tanımlı' : ' · APP_ORIGIN tanımlı değil'}
              </p>
            </div>
            <button
              type="button"
              onClick={loadDiagnostics}
              disabled={diagLoading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E8F5EC] hover:bg-[#DCE7DE] text-[#123E2C] text-xs font-semibold disabled:opacity-60 self-start sm:self-auto"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${diagLoading ? 'animate-spin' : ''}`} />
              {diagLoading ? 'Kontrol Ediliyor...' : 'Tanılamayı Yenile'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {diagnostics.checks.map((chk) => (
              <div
                key={chk.key}
                className="p-3.5 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] flex flex-col justify-between gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-[#19372A]">{chk.label}</span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold shrink-0 ${
                      STATUS_BADGE[chk.status]
                    }`}
                  >
                    {chk.status === 'green' && <CheckCircle2 className="w-3 h-3" />}
                    {chk.status === 'yellow' && <AlertTriangle className="w-3 h-3" />}
                    {chk.status === 'red' && <XCircle className="w-3 h-3" />}
                    {chk.summary}
                  </span>
                </div>
                <p className="text-[11px] text-[#718277] leading-relaxed">{chk.detail}</p>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-[#DCE7DE]">
            <h3 className="text-xs font-bold text-[#19372A] mb-2">
              Son Kimlik Doğrulama Deneme Kayıtları (Maskeli · Gizli Veri İçermez)
            </h3>
            {diagnostics.recentLogs.length === 0 ? (
              <p className="text-xs text-[#718277]">
                Bu sunucu oturumunda henüz kaydedilmiş kimlik doğrulama denemesi yok.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE7DE] text-[#718277]">
                      <th className="py-2 pr-3 font-medium">İstek ID</th>
                      <th className="py-2 pr-3 font-medium">Tarih</th>
                      <th className="py-2 pr-3 font-medium">İşlem</th>
                      <th className="py-2 pr-3 font-medium">HTTP</th>
                      <th className="py-2 pr-3 font-medium">Supabase Kodu</th>
                      <th className="py-2 pr-3 font-medium">Kategori</th>
                      <th className="py-2 font-medium">Sonuç</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE7DE]/60">
                    {diagnostics.recentLogs.slice(0, 20).map((entry) => (
                      <tr key={entry.requestId}>
                        <td className="py-2 pr-3 font-mono-tabular text-[#718277]">{entry.requestId}</td>
                        <td className="py-2 pr-3 text-[#718277] tabular-nums whitespace-nowrap">
                          {formatIstanbulDateTime(entry.timestamp)}
                        </td>
                        <td className="py-2 pr-3 font-medium text-[#19372A]">
                          {OPERATION_LABELS[entry.operation] || entry.operation}
                        </td>
                        <td className="py-2 pr-3 font-mono-tabular text-[#19372A]">{entry.httpStatus}</td>
                        <td className="py-2 pr-3 font-mono-tabular text-[#718277]">
                          {entry.supabaseErrorCode || '—'}
                        </td>
                        <td className="py-2 pr-3 font-mono-tabular text-[#718277]">
                          {entry.errorCategory || '—'}
                        </td>
                        <td className="py-2">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                              entry.success ? STATUS_BADGE.green : STATUS_BADGE.red
                            }`}
                          >
                            {entry.success ? 'Başarılı' : 'Başarısız'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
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

      {/* Veritabanı Sıfırlama */}
      <section className="bg-white border border-[#D95757]/40 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-bold text-[#8F2424] flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-[#D95757]" /> Veritabanını Sıfırla (Tüm Bilgileri Sil)
            </h2>
            <p className="text-xs text-[#718277] mt-1 max-w-2xl leading-relaxed">
              Tüm kayıtlı öğrenci hesaplarını, Supabase Auth kullanıcılarını, RFID kart eşleşmelerini,
              geri dönüşüm olaylarını, puan defteri hareketlerini, kazanılan rozetleri, görev ilerlemelerini,
              ödül taleplerini ve denetim kayıtlarını kalıcı olarak siler.
            </p>
          </div>
          {!resetPanelOpen && (
            <button
              type="button"
              onClick={() => {
                setResetPanelOpen(true);
                setResetConfirmText('');
                setError(null);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#D95757] hover:bg-[#B83E3E] text-white text-xs font-semibold shrink-0 self-start sm:self-auto transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Veritabanındaki Tüm Bilgileri Sil
            </button>
          )}
        </div>

        {resetPanelOpen && (
          <form
            onSubmit={handleResetDatabase}
            className="p-4 rounded-xl bg-[#D95757]/8 border border-[#D95757]/30 space-y-3"
          >
            <p className="text-xs font-semibold text-[#8F2424]">
              Bu işlem geri alınamaz. Devam etmek için aşağıdaki kutuya büyük harflerle{' '}
              <span className="font-mono-tabular underline">SIFIRLA</span> yazın.
            </p>

            <label className="flex items-start gap-2.5 text-xs text-[#19372A] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteCatalogAndClasses}
                onChange={(e) => setDeleteCatalogAndClasses(e.target.checked)}
                className="mt-0.5 rounded border-[#DCE7DE] accent-[#D95757]"
              />
              <span>
                Sınıfları, görev şablonlarını, rozet kurallarını, ödül kataloğunu ve karbon katsayılarını da sil
                (işaretlenmezse öğrenci ve işlem verileri silinir, sınıflar korunur)
              </span>
            </label>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <input
                type="text"
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                placeholder="SIFIRLA"
                aria-label="Sıfırlama Onayı"
                className="px-3 py-2 rounded-xl border border-[#D95757]/40 bg-white text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#D95757] sm:w-56"
              />
              <button
                type="submit"
                disabled={resettingDb || resetConfirmText.trim() !== 'SIFIRLA'}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#D95757] hover:bg-[#B83E3E] text-white text-xs font-semibold disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {resettingDb ? 'Siliniyor...' : 'Kalıcı Olarak Sil'}
              </button>
              <button
                type="button"
                disabled={resettingDb}
                onClick={() => {
                  setResetPanelOpen(false);
                  setResetConfirmText('');
                }}
                className="px-4 py-2 rounded-xl border border-[#DCE7DE] bg-white hover:bg-[#F5F8F5] text-[#19372A] text-xs font-semibold"
              >
                Vazgeç
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
};
