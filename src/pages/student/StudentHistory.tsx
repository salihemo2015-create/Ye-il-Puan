import React, { useEffect, useMemo, useState } from 'react';
import { CreditCard, Printer, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import {
  formatCo2e,
  formatIstanbulDateTime,
  formatNumberTR,
  formatWeight,
  materialLabel,
  rfidStatusLabel,
} from '../../lib/formatters';
import type { PointTransaction, RecyclingEvent, RfidCardInfo } from '../../types';

interface HistoryPayload {
  profile: {
    id: string;
    full_name: string;
    email: string;
    class_name: string | null;
  };
  rfid_cards: RfidCardInfo[];
  balance: number;
  earned_points: number;
  spent_points: number;
  material_stats: {
    pet: { count: number; weight_g: number; co2e_g: number; hasCo2: boolean };
    glass: { count: number; weight_g: number; co2e_g: number; hasCo2: boolean };
    metal: { count: number; weight_g: number; co2e_g: number; hasCo2: boolean };
  };
  events: RecyclingEvent[];
  transactions: PointTransaction[];
}

export const StudentHistory: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<HistoryPayload | null>(null);
  const [chartScale, setChartScale] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('weekly');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newUid, setNewUid] = useState('');
  const [resubmitBusy, setResubmitBusy] = useState(false);
  const [resubmitMsg, setResubmitMsg] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .get<HistoryPayload>('/api/student/history', token)
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Geçmiş yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [token]);

  const chartData = useMemo(() => {
    if (!data) return [];
    const map = new Map<string, number>();
    for (const ev of data.events) {
      const d = new Date(ev.created_at);
      let key = '';
      if (chartScale === 'daily') {
        key = new Intl.DateTimeFormat('tr-TR', {
          timeZone: 'Europe/Istanbul',
          day: '2-digit',
          month: '2-digit',
        }).format(d);
      } else if (chartScale === 'weekly') {
        key = new Intl.DateTimeFormat('tr-TR', {
          timeZone: 'Europe/Istanbul',
          month: 'short',
          day: '2-digit',
        }).format(d);
      } else if (chartScale === 'monthly') {
        key = new Intl.DateTimeFormat('tr-TR', {
          timeZone: 'Europe/Istanbul',
          month: 'short',
          year: 'numeric',
        }).format(d);
      } else {
        key = new Intl.DateTimeFormat('tr-TR', {
          timeZone: 'Europe/Istanbul',
          year: 'numeric',
        }).format(d);
      }
      map.set(key, (map.get(key) || 0) + ev.item_count);
    }
    return [...map.entries()].map(([label, items]) => ({ label, items })).reverse();
  }, [data, chartScale]);

  const handleResubmitRfid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUid.trim()) return;
    setResubmitBusy(true);
    setResubmitMsg(null);
    setError(null);
    try {
      await api.post('/api/student/rfid-resubmit', { uidRaw: newUid.trim() }, token);
      setNewUid('');
      setResubmitMsg('Yeni RFID kart başvurunuz alındı ve yönetici onayına gönderildi.');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kart yeniden gönderilemedi.');
    } finally {
      setResubmitBusy(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={3} />;
  if (error && !data) return <ErrorBanner message={error} onRetry={load} />;
  if (!data) return null;

  const currentCard = data.rfid_cards[0] || null;
  const canResubmit = !currentCard || currentCard.status === 'rejected' || currentCard.status === 'revoked';

  return (
    <div className="space-y-6 animate-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#19372A]">Geçmişim ve Profil</h1>
          <p className="text-sm text-[#718277] mt-0.5">
            Kişisel profil bilgileriniz, RFID kart durumunuz ve puan defteriniz.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-[#DCE7DE] text-xs font-semibold text-[#19372A] hover:bg-[#F5F8F5] self-start print:hidden"
        >
          <Printer className="w-4 h-4" />
          Kişisel Raporu Yazdır / PDF
        </button>
      </div>

      {error && <ErrorBanner message={error} />}
      {resubmitMsg && (
        <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 text-sm text-[#19372A]">
          {resubmitMsg}
        </div>
      )}

      {/* Profil + RFID + Bakiye Ayrımı */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-2">
          <div className="text-xs font-semibold text-[#718277]">Öğrenci Profili</div>
          <div className="font-display text-lg font-bold text-[#19372A]">{data.profile.full_name}</div>
          <div className="text-xs text-[#718277]">Sınıf: {data.profile.class_name || 'Atanmamış'}</div>
          <div className="text-xs text-[#718277]">E-posta: {data.profile.email}</div>
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#718277]">RFID Kart Durumu</span>
            <CreditCard className="w-4 h-4 text-[#178653]" />
          </div>
          {currentCard ? (
            <>
              <div className="font-mono-tabular text-base font-bold text-[#19372A]">
                UID: {currentCard.uid_masked} · {rfidStatusLabel(currentCard.status)}
              </div>
              {currentCard.rejection_reason && (
                <p className="text-xs text-[#D95757]">Gerekçe: {currentCard.rejection_reason}</p>
              )}
            </>
          ) : (
            <p className="text-xs text-[#718277]">Kayıtlı RFID kartı bulunamadı.</p>
          )}
          {canResubmit && (
            <form onSubmit={handleResubmitRfid} className="pt-2 flex gap-2">
              <input
                type="text"
                value={newUid}
                onChange={(e) => setNewUid(e.target.value)}
                placeholder="Yeni kart UID"
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#DCE7DE] bg-[#F5F8F5] text-xs font-mono-tabular uppercase"
              />
              <button
                type="submit"
                disabled={resubmitBusy}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#178653] text-white text-xs font-semibold whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                Gönder
              </button>
            </form>
          )}
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-2">
          <div className="text-xs font-semibold text-[#718277]">Puan Muhasebesi Özeti</div>
          <div className="grid grid-cols-3 gap-2 pt-1">
            <div>
              <div className="text-[11px] text-[#718277]">Kazanılan</div>
              <div className="font-display text-lg font-bold text-[#29B56F] tabular-nums">
                +{data.earned_points}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#718277]">Harcanan</div>
              <div className="font-display text-lg font-bold text-[#D95757] tabular-nums">
                -{data.spent_points}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#718277]">Bakiye</div>
              <div className="font-display text-lg font-bold text-[#19372A] tabular-nums">
                {data.balance}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Malzeme Bazlı Detay + Aktivite Grafiği */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-[#19372A]">Malzeme Bazlı Katkı</h2>
          {(['pet', 'glass', 'metal'] as const).map((mat) => {
            const st = data.material_stats[mat];
            return (
              <div key={mat} className="p-3 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] flex items-center justify-between">
                <div>
                  <div className="text-sm font-bold text-[#19372A]">{materialLabel(mat)}</div>
                  <div className="text-xs text-[#718277] tabular-nums">
                    {st.count} adet · {formatWeight(st.weight_g)} (tahmini)
                  </div>
                </div>
                <div className="text-right text-xs font-semibold text-[#178653] tabular-nums">
                  {st.hasCo2 ? `${formatNumberTR(st.co2e_g / 1000, 3)} kg CO₂e` : 'Katsayı yok'}
                </div>
              </div>
            );
          })}
        </div>

        <div className="lg:col-span-7 bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="font-display text-base font-bold text-[#19372A]">Aktivite Grafiği</h2>
            <div className="flex items-center gap-1 p-1 bg-[#F5F8F5] border border-[#DCE7DE] rounded-xl">
              {(
                [
                  { id: 'daily', label: 'Günlük' },
                  { id: 'weekly', label: 'Haftalık' },
                  { id: 'monthly', label: 'Aylık' },
                  { id: 'yearly', label: 'Yıllık' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setChartScale(s.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                    chartScale === s.id ? 'bg-[#178653] text-white' : 'text-[#718277]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          {chartData.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-sm text-[#718277]">
              Grafik için henüz onaylı geri dönüşüm işlemi bulunmuyor.
            </div>
          ) : (
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#DCE7DE" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#718277' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#718277' }} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #DCE7DE', fontSize: 12 }} />
                  <Bar dataKey="items" name="Atık Adedi" fill="#178653" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Onaylı Atık İşlemleri */}
      <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
        <h2 className="font-display text-base font-bold text-[#19372A] mb-3">Geri Dönüşüm İşlem Geçmişi</h2>
        {data.events.length === 0 ? (
          <EmptyState
            title="İşlem geçmişi boş"
            description="Okul geri dönüşüm kutusunda doğrulanmış atıklarınız burada listelenir."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7DE] text-xs text-[#718277]">
                  <th className="py-2 pr-3 font-medium">Tarih</th>
                  <th className="py-2 pr-3 font-medium">Malzeme</th>
                  <th className="py-2 pr-3 font-medium">Ağırlık / Yöntem</th>
                  <th className="py-2 pr-3 font-medium">CO₂e / Katsayı</th>
                  <th className="py-2 pr-3 font-medium">Doğrulama</th>
                  <th className="py-2 text-right font-medium">Puan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7DE]/60">
                {data.events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2.5 pr-3 text-xs text-[#718277] tabular-nums whitespace-nowrap">
                      {formatIstanbulDateTime(ev.created_at)}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold text-[#19372A]">{materialLabel(ev.material)}</td>
                    <td className="py-2.5 pr-3 text-xs text-[#718277] tabular-nums">
                      {formatWeight(ev.weight_g)} ({ev.weight_method === 'load_cell_measured' ? 'ölçülmüş' : 'tahmini'})
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-[#19372A] tabular-nums">
                      {formatCo2e(ev.estimated_co2e_avoided_g)}
                      {ev.factor_source ? ` · ${ev.factor_source}` : ''}
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-[#718277] tabular-nums">
                      Gemini %{Math.round(ev.confidence)} · GPIO{ev.servo_gpio}
                    </td>
                    <td className="py-2.5 text-right font-bold text-[#178653] tabular-nums">
                      +{ev.points_awarded}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
