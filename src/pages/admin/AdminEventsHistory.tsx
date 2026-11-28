import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatCo2e, formatIstanbulDateTime, formatWeight, materialLabel } from '../../lib/formatters';
import type { RecyclingEvent } from '../../types';

export const AdminEventsHistory: React.FC = () => {
  const [events, setEvents] = useState<RecyclingEvent[]>([]);
  const [materialFilter, setMaterialFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    const qs = materialFilter ? `?material=${materialFilter}` : '';
    api
      .get<{ events: RecyclingEvent[] }>(`/api/admin/events${qs}`)
      .then((res) => setEvents(res.events))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'İşlemler yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [materialFilter]);

  return (
    <div className="space-y-6 animate-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#19372A]">İşlem Geçmişi</h1>
          <p className="text-sm text-[#718277] mt-0.5">
            Tüm doğrulanan atık teslimleri, servo yönlendirmeleri ve CO₂e kayıtları.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Malzeme filtresi"
            value={materialFilter}
            onChange={(e) => setMaterialFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#DCE7DE] bg-white text-xs font-semibold"
          >
            <option value="">Tüm Malzemeler</option>
            <option value="pet">PET Şişe</option>
            <option value="glass">Cam</option>
            <option value="metal">Metal Kutu</option>
          </select>

          <a
            href="/api/admin/export?format=csv"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#178653] text-white text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" /> CSV (Excel)
          </a>
          <a
            href="/api/admin/export?format=json"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#DCE7DE] text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" /> JSON
          </a>
        </div>
      </div>

      {loading ? (
        <LoadingSkeleton rows={3} />
      ) : error ? (
        <ErrorBanner message={error} onRetry={load} />
      ) : events.length === 0 ? (
        <EmptyState title="Kayıt bulunamadı" description="Seçilen filtreye uygun geri dönüşüm işlemi henüz yok." />
      ) : (
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5 overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#DCE7DE] text-xs text-[#718277]">
                <th className="py-2 pr-3 font-medium">Tarih (TR)</th>
                <th className="py-2 pr-3 font-medium">Öğrenci / Sınıf</th>
                <th className="py-2 pr-3 font-medium">Malzeme</th>
                <th className="py-2 pr-3 font-medium">Ağırlık</th>
                <th className="py-2 pr-3 font-medium">CO₂e</th>
                <th className="py-2 pr-3 font-medium">Servo / Güven</th>
                <th className="py-2 text-right font-medium">Puan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE7DE]/60">
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td className="py-2.5 pr-3 text-xs text-[#718277] tabular-nums whitespace-nowrap">
                    {formatIstanbulDateTime(ev.created_at)}
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="font-semibold text-[#19372A]">{ev.student_name}</div>
                    <div className="text-xs text-[#718277]">{ev.class_name} · {ev.scan_id}</div>
                  </td>
                  <td className="py-2.5 pr-3 font-semibold">{materialLabel(ev.material)}</td>
                  <td className="py-2.5 pr-3 text-xs text-[#718277] tabular-nums">{formatWeight(ev.weight_g)}</td>
                  <td className="py-2.5 pr-3 text-xs tabular-nums">{formatCo2e(ev.estimated_co2e_avoided_g)}</td>
                  <td className="py-2.5 pr-3 text-xs font-mono-tabular">
                    GPIO{ev.servo_gpio} · %{Math.round(ev.confidence)}
                  </td>
                  <td className="py-2.5 text-right font-bold text-[#178653] tabular-nums">+{ev.points_awarded}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
