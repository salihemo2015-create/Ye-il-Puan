import React, { useEffect, useState } from 'react';
import { Trophy, Users } from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatCo2e, formatNumberTR, formatWeight } from '../../lib/formatters';
import type { ClassRankRow, RankingMode } from '../../types';

interface RankingResponse {
  mode: RankingMode;
  period: 'weekly' | 'monthly' | 'yearly';
  my_class_id: string | null;
  classes: ClassRankRow[];
  individuals: Array<{
    rank: number;
    display_name: string;
    class_name: string;
    points: number;
    items: number;
  }>;
  trend_7d: Array<Record<string, string | number>>;
  trend_class_names: string[];
}

const LINE_COLORS = ['#178653', '#347FCB', '#1A9B8A', '#7866C6'];

export const StudentClassCompetition: React.FC<{ token: string }> = ({ token }) => {
  const [tab, setTab] = useState<'classes' | 'individuals'>('classes');
  const [period, setPeriod] = useState<'weekly' | 'monthly' | 'yearly'>('monthly');
  const [data, setData] = useState<RankingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .get<RankingResponse>(`/api/student/class-ranking?period=${period}`, token)
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Sıralama yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [token, period]);

  const myClass = data?.classes.find((c) => c.id === data.my_class_id) || null;

  return (
    <div className="space-y-6 animate-page-enter">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#19372A]">Sınıflar Arası Yarışma</h1>
          <p className="text-sm text-[#718277] mt-0.5">
            Sıralama ölçütü:{' '}
            {data?.mode === 'avg_per_student'
              ? 'Öğrenci başına ortalama puan (sınıf mevcuduna göre dengeli)'
              : 'Toplam puan'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-white border border-[#DCE7DE] rounded-xl">
            <button
              type="button"
              onClick={() => setTab('classes')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                tab === 'classes' ? 'bg-[#178653] text-white' : 'text-[#718277]'
              }`}
            >
              Sınıf Sıralaması
            </button>
            <button
              type="button"
              onClick={() => setTab('individuals')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                tab === 'individuals' ? 'bg-[#178653] text-white' : 'text-[#718277]'
              }`}
            >
              Bireysel Sıralama
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 bg-white border border-[#DCE7DE] rounded-xl">
            {(
              [
                { id: 'weekly', label: 'Haftalık' },
                { id: 'monthly', label: 'Aylık' },
                { id: 'yearly', label: 'Yıllık' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  period === p.id ? 'bg-[#123E2C] text-white' : 'text-[#718277]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <LoadingSkeleton rows={3} />
      ) : error ? (
        <ErrorBanner message={error} onRetry={load} />
      ) : !data ? null : tab === 'classes' ? (
        <>
          {/* İlk 3 Sınıf Kupa Podyumu */}
          {data.classes.length === 0 ? (
            <EmptyState title="Henüz sınıf verisi yok" description="Sınıflar tanımlandığında sıralama burada görünecektir." />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {data.classes.slice(0, 3).map((cls, idx) => (
                <div
                  key={cls.id}
                  className={`bg-white border rounded-2xl p-5 ${
                    cls.id === data.my_class_id ? 'border-[#178653]' : 'border-[#DCE7DE]'
                  }`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold text-[#718277] tabular-nums">
                      {idx + 1}. Sıra · {cls.grade_level}
                    </span>
                    <Trophy
                      className="w-5 h-5"
                      style={{
                        color: idx === 0 ? '#F2B84B' : idx === 1 ? '#77838D' : '#E9A23B',
                      }}
                    />
                  </div>
                  <div className="font-display text-2xl font-bold text-[#19372A]">{cls.name}</div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-[#718277]">Atık Adedi:</span>{' '}
                      <strong className="tabular-nums">{cls.total_items}</strong>
                    </div>
                    <div>
                      <span className="text-[#718277]">Katılım:</span>{' '}
                      <strong className="tabular-nums">%{cls.participation_rate_pct}</strong>
                    </div>
                    <div>
                      <span className="text-[#718277]">Ağırlık:</span>{' '}
                      <strong className="tabular-nums">{formatWeight(cls.total_weight_g)}</strong>
                    </div>
                    <div>
                      <span className="text-[#718277]">Tahmini CO₂e:</span>{' '}
                      <strong className="tabular-nums">{formatCo2e(cls.total_co2e_g)}</strong>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Kendi Sınıfının Hedef Çubuğu & Sıradaki Sınıf */}
          {myClass && (
            <div className="bg-[#E8F5EC] border border-[#29B56F]/30 rounded-2xl p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
                <div>
                  <h2 className="font-display text-base font-bold text-[#123E2C]">
                    Sınıfın: {myClass.name} ({myClass.rank}. Sıra)
                  </h2>
                  <p className="text-xs text-[#19372A]/80">
                    {myClass.rank === 1
                      ? 'Sınıfınız şu anda dönem lideri konumunda.'
                      : `Bir üst sıradaki sınıfı geçmek için gereken tahmini puan: ${myClass.points_to_next_rank} puan`}
                  </p>
                </div>
                <span className="text-xs font-bold text-[#123E2C] tabular-nums">
                  Hedef: {myClass.total_items} / {myClass.target_items} atık
                </span>
              </div>
              <div className="h-3 bg-white rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#178653] rounded-full"
                  style={{
                    width: `${Math.min(100, Math.round((myClass.total_items / myClass.target_items) * 100))}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Son 7 Günlük Gelişim Grafiği */}
          <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
            <h2 className="font-display text-base font-bold text-[#19372A] mb-3">
              Son 7 Günlük Sınıf Katılım Grafiği
            </h2>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.trend_7d} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#DCE7DE" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#718277' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#718277' }} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #DCE7DE', fontSize: 12 }} />
                  <Legend />
                  {data.trend_class_names.map((name, idx) => (
                    <Line
                      key={name}
                      type="monotone"
                      dataKey={name}
                      stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                      strokeWidth={2.5}
                      dot={{ r: 3 }}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Tam Sınıf Sıralama Listesi */}
          <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
            <h2 className="font-display text-base font-bold text-[#19372A] mb-3">Sınıf Sıralama Tablosu</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#DCE7DE] text-xs text-[#718277]">
                    <th className="py-2 pr-3 font-medium">Sıra</th>
                    <th className="py-2 pr-3 font-medium">Sınıf</th>
                    <th className="py-2 pr-3 font-medium text-right">Atık</th>
                    <th className="py-2 pr-3 font-medium text-right">Ağırlık</th>
                    <th className="py-2 pr-3 font-medium text-right">Katılım Oranı</th>
                    <th className="py-2 pr-3 font-medium text-right">Öğr. Ort. Puan</th>
                    <th className="py-2 font-medium text-right">Toplam Puan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE7DE]/60">
                  {data.classes.map((cls) => (
                    <tr
                      key={cls.id}
                      className={cls.id === data.my_class_id ? 'bg-[#E8F5EC]/60 font-medium' : ''}
                    >
                      <td className="py-2.5 pr-3 tabular-nums font-bold">{cls.rank}</td>
                      <td className="py-2.5 pr-3">{cls.name}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{cls.total_items}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{formatWeight(cls.total_weight_g)}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">%{cls.participation_rate_pct}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {formatNumberTR(cls.avg_points_per_student, 2)}
                      </td>
                      <td className="py-2.5 text-right tabular-nums font-bold text-[#178653]">
                        {cls.total_points}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* Bireysel Sıralama (E-posta veya UID olmadan) */
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Users className="w-4 h-4 text-[#178653]" />
            <h2 className="font-display text-base font-bold text-[#19372A]">
              Bireysel Liderlik Tablosu (Gizlilik Korumalı)
            </h2>
          </div>
          {data.individuals.length === 0 ? (
            <EmptyState title="Henüz bireysel kayıt yok" description="Dönem içinde atık teslim edildikçe sıralama oluşacaktır." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#DCE7DE] text-xs text-[#718277]">
                    <th className="py-2 pr-4 font-medium">Sıra</th>
                    <th className="py-2 pr-4 font-medium">Öğrenci</th>
                    <th className="py-2 pr-4 font-medium">Sınıf</th>
                    <th className="py-2 pr-4 font-medium text-right">Atık</th>
                    <th className="py-2 font-medium text-right">Dönem Puanı</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE7DE]/60">
                  {data.individuals.map((row) => (
                    <tr key={`${row.rank}-${row.display_name}`}>
                      <td className="py-2.5 pr-4 tabular-nums font-bold">{row.rank}</td>
                      <td className="py-2.5 pr-4 font-medium text-[#19372A]">{row.display_name}</td>
                      <td className="py-2.5 pr-4 text-xs text-[#718277]">{row.class_name}</td>
                      <td className="py-2.5 pr-4 text-right tabular-nums">{row.items}</td>
                      <td className="py-2.5 text-right tabular-nums font-bold text-[#178653]">
                        {row.points}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
