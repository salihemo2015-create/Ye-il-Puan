import React from 'react';
import {
  Award,
  Coins,
  Gift,
  Leaf,
  PackageCheck,
  Scale,
  Target,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BadgeIcon } from '../../components/BadgeIcon';
import { EmptyState } from '../../components/UiStates';
import {
  formatCo2e,
  formatIstanbulDateTime,
  formatNumberTR,
  formatWeight,
  materialColor,
  materialLabel,
} from '../../lib/formatters';
import type {
  BadgeItem,
  ClassRankRow,
  MissionItem,
  RecyclingEvent,
  RewardItem,
  RfidCardInfo,
} from '../../types';

export interface StudentDashboardPayload {
  profile: {
    id: string;
    full_name: string;
    email: string;
    class_id: string | null;
    class_name: string | null;
  };
  rfid: RfidCardInfo | null;
  summary: {
    balance: number;
    total_items: number;
    total_weight_g: number;
    weight_method: 'estimated_per_item' | 'load_cell_measured';
    estimated_co2e_avoided_g: number | null;
    earned_badges_count: number;
    total_badges_count: number;
    active_missions_count: number;
    completed_missions_count: number;
  };
  material_breakdown: { pet: number; glass: number; metal: number };
  weekly_series: Array<{ date: string; label: string; pet: number; glass: number; metal: number; total: number }>;
  recent_events: RecyclingEvent[];
  my_class_rank: ClassRankRow | null;
  latest_badge: BadgeItem | null;
  active_missions: MissionItem[];
  featured_rewards: RewardItem[];
}

interface StudentOverviewProps {
  data: StudentDashboardPayload;
  onNavigate: (tab: string) => void;
}

export const StudentOverview: React.FC<StudentOverviewProps> = ({ data, onNavigate }) => {
  const { profile, summary, material_breakdown, weekly_series, recent_events, my_class_rank, latest_badge, active_missions, featured_rewards } = data;
  const totalMat = Math.max(1, material_breakdown.pet + material_breakdown.glass + material_breakdown.metal);

  return (
    <div className="space-y-6 animate-page-enter">
      {/* Karşılama */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#718277]">
            Öğrenci Çalışma Alanı · {profile.class_name || 'Sınıf Atanmamış'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#19372A] mt-1">
            Merhaba, {profile.full_name}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('impact')}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-sm font-semibold transition-colors self-start sm:self-auto whitespace-nowrap"
        >
          <Leaf className="w-4 h-4" />
          Karbon Laboratuvarını Aç
        </button>
      </div>

      {/* 6 Özet Kartı */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-[#718277]">Kullanılabilir Yeşil Puan</span>
            <Coins className="w-4 h-4 text-[#F2B84B]" />
          </div>
          <div className="font-display text-3xl font-bold text-[#19372A] tabular-nums">
            {formatNumberTR(summary.balance, 0)}
          </div>
          <p className="text-xs text-[#718277] mt-1">Puan defterindeki net bakiye</p>
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-[#718277]">Onaylanmış Atık Adedi</span>
            <PackageCheck className="w-4 h-4 text-[#178653]" />
          </div>
          <div className="font-display text-3xl font-bold text-[#19372A] tabular-nums">
            {formatNumberTR(summary.total_items, 0)}
          </div>
          <p className="text-xs text-[#718277] mt-1">Kamera ve servo ile doğrulanan</p>
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-[#718277]">Toplam Atık Ağırlığı</span>
            <Scale className="w-4 h-4 text-[#347FCB]" />
          </div>
          <div className="font-display text-3xl font-bold text-[#19372A] tabular-nums">
            {formatWeight(summary.total_weight_g)}
          </div>
          <p className="text-xs text-[#718277] mt-1">
            Yöntem: {summary.weight_method === 'load_cell_measured' ? 'Ölçülmüş' : 'Tahmini (parça başı)'}
          </p>
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-[#718277]">Tahmini Önlenen CO₂e</span>
            <Leaf className="w-4 h-4 text-[#29B56F]" />
          </div>
          {summary.estimated_co2e_avoided_g != null ? (
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#19372A] tabular-nums">
              {formatCo2e(summary.estimated_co2e_avoided_g)}
            </div>
          ) : (
            <div className="font-display text-lg font-semibold text-[#718277] min-h-[36px] flex items-center">
              Henüz veri/katsayı yok
            </div>
          )}
          <p className="text-xs text-[#718277] mt-1">Onaylı bilimsel katsayılara göre</p>
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-[#718277]">Kazanılan Rozet</span>
            <Award className="w-4 h-4 text-[#F2B84B]" />
          </div>
          <div className="font-display text-3xl font-bold text-[#19372A] tabular-nums">
            {summary.earned_badges_count} / {summary.total_badges_count}
          </div>
          <p className="text-xs text-[#718277] mt-1">Başarı rozetleri koleksiyonu</p>
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-[#718277]">Aktif Görev İlerlemesi</span>
            <Target className="w-4 h-4 text-[#7866C6]" />
          </div>
          <div className="font-display text-3xl font-bold text-[#19372A] tabular-nums">
            {summary.completed_missions_count} / {summary.active_missions_count}
          </div>
          <p className="text-xs text-[#718277] mt-1">Tamamlanan / aktif görev sayısı</p>
        </div>
      </div>

      {/* Orta Alan: Haftalık Grafik + Malzeme Dağılımı + Sınıf Sırası */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-base font-bold text-[#19372A]">Haftalık Atık Grafiği</h2>
              <p className="text-xs text-[#718277]">Son 7 gün (Europe/Istanbul saati)</p>
            </div>
            <TrendingUp className="w-4 h-4 text-[#178653]" />
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weekly_series} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE7DE" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#718277' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#718277' }} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #DCE7DE',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="pet" name="PET" stackId="a" fill="#347FCB" radius={[0, 0, 0, 0]} />
                <Bar dataKey="glass" name="Cam" stackId="a" fill="#1A9B8A" radius={[0, 0, 0, 0]} />
                <Bar dataKey="metal" name="Metal" stackId="a" fill="#77838D" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-5">
          {/* Malzeme Dağılımı */}
          <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
            <h2 className="font-display text-base font-bold text-[#19372A] mb-3">
              Cam / PET / Metal Dağılımı
            </h2>
            <div className="space-y-3">
              {(['pet', 'glass', 'metal'] as const).map((mat) => {
                const count = material_breakdown[mat];
                const pct = summary.total_items > 0 ? Math.round((count / totalMat) * 100) : 0;
                return (
                  <div key={mat}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-semibold text-[#19372A]">{materialLabel(mat)}</span>
                      <span className="text-[#718277] tabular-nums">
                        {count} adet (%{pct})
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-[#F5F8F5] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: materialColor(mat) }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Sınıf Sıralamasındaki Konum */}
          <div className="bg-[#E8F5EC] border border-[#29B56F]/30 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#123E2C]">Sınıf Sıralamasındaki Konum</span>
              <button
                type="button"
                onClick={() => onNavigate('competition')}
                className="text-xs font-semibold text-[#178653] hover:underline"
              >
                Detaylar
              </button>
            </div>
            {my_class_rank ? (
              <div>
                <div className="font-display text-2xl font-bold text-[#123E2C] tabular-nums">
                  {my_class_rank.name} · {my_class_rank.rank}. Sıra
                </div>
                <p className="text-xs text-[#19372A]/80 mt-1 tabular-nums">
                  {my_class_rank.total_items} onaylı atık · {my_class_rank.total_points} puan
                  {my_class_rank.rank > 1 &&
                    ` · Bir üst sıra için ${my_class_rank.points_to_next_rank} puan`}
                </p>
              </div>
            ) : (
              <p className="text-sm text-[#718277]">Henüz sınıf sıralama verisi bulunmuyor.</p>
            )}
          </div>
        </div>
      </div>

      {/* Alt Alan: Aktif Görevler, Son Rozet, Öne Çıkan Ödüller */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Aktif Görevler */}
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-base font-bold text-[#19372A]">Aktif Görevler</h2>
            <button
              type="button"
              onClick={() => onNavigate('missions')}
              className="text-xs font-semibold text-[#178653] hover:underline"
            >
              Tümü
            </button>
          </div>
          {active_missions.length === 0 ? (
            <p className="text-sm text-[#718277]">Şu anda aktif görev yok.</p>
          ) : (
            <div className="space-y-3">
              {active_missions.map((m) => {
                const cur = m.current_count || 0;
                const pct = Math.min(100, Math.round((cur / m.target_count) * 100));
                return (
                  <div key={m.id} className="p-3 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE]">
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#19372A]">
                      <span className="truncate">{m.title}</span>
                      <span className="text-[#7866C6] shrink-0 tabular-nums">+{m.bonus_points} P</span>
                    </div>
                    <div className="h-2 rounded-full bg-white mt-2 overflow-hidden">
                      <div className="h-full bg-[#29B56F] rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="text-[11px] text-[#718277] mt-1 tabular-nums">
                      {cur} / {m.target_count} tamamlandı
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Son Kazanılan Rozet & Sıradaki Hedef */}
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-base font-bold text-[#19372A]">Son Kazanılan Rozet</h2>
              <button
                type="button"
                onClick={() => onNavigate('badges')}
                className="text-xs font-semibold text-[#178653] hover:underline"
              >
                Rozetlerim
              </button>
            </div>
            {latest_badge ? (
              <div className="flex items-start gap-3.5 p-3 rounded-xl bg-[#E8F5EC]/60 border border-[#DCE7DE]">
                <BadgeIcon iconKey={latest_badge.icon_key} earned size="md" />
                <div>
                  <div className="font-semibold text-sm text-[#19372A]">{latest_badge.title}</div>
                  <p className="text-xs text-[#718277] mt-0.5">{latest_badge.description}</p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-[#718277]">
                Henüz rozet kazanmadınız. İlk onaylı atığınızı teslim ederek İlk Adım rozetini açabilirsiniz.
              </p>
            )}
          </div>
          <div className="mt-4 pt-3 border-t border-[#DCE7DE] text-xs text-[#718277]">
            Toplam {summary.earned_badges_count} rozet kazanıldı · Sıradaki hedefler Rozetlerim sekmesinde
          </div>
        </div>

        {/* Ödül Mağazasından Öne Çıkanlar */}
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-base font-bold text-[#19372A]">Öne Çıkan Ödüller</h2>
            <button
              type="button"
              onClick={() => onNavigate('rewards')}
              className="text-xs font-semibold text-[#178653] hover:underline"
            >
              Mağaza
            </button>
          </div>
          {featured_rewards.length === 0 ? (
            <p className="text-sm text-[#718277]">Henüz aktif ödül tanımlanmadı.</p>
          ) : (
            <div className="space-y-2.5">
              {featured_rewards.map((rw) => (
                <div
                  key={rw.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Gift className="w-4 h-4 text-[#F2B84B] shrink-0" />
                    <span className="text-xs font-semibold text-[#19372A] truncate">{rw.title}</span>
                  </div>
                  <span className="text-xs font-bold text-[#178653] tabular-nums shrink-0">
                    {rw.points_cost} P
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Kişisel Son Hareketler */}
      <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-base font-bold text-[#19372A]">Kişisel Son Hareketler</h2>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="text-xs font-semibold text-[#178653] hover:underline"
          >
            Tüm Geçmiş
          </button>
        </div>

        {recent_events.length === 0 ? (
          <EmptyState
            title="Henüz geri dönüşüm kaydınız bulunmuyor"
            description="RFID kartınız yönetici tarafından onaylandıktan sonra okul geri dönüşüm kutusunu kullanarak ilk puanlarınızı kazanabilirsiniz."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7DE] text-xs text-[#718277]">
                  <th className="py-2.5 pr-4 font-medium">Tarih / Saat</th>
                  <th className="py-2.5 pr-4 font-medium">Malzeme</th>
                  <th className="py-2.5 pr-4 font-medium">Ağırlık (Yöntem)</th>
                  <th className="py-2.5 pr-4 font-medium">Tahmini CO₂e</th>
                  <th className="py-2.5 text-right font-medium">Puan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7DE]/60">
                {recent_events.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#F5F8F5]/70">
                    <td className="py-2.5 pr-4 text-xs text-[#718277] whitespace-nowrap tabular-nums">
                      {formatIstanbulDateTime(ev.created_at)}
                    </td>
                    <td className="py-2.5 pr-4 font-semibold text-[#19372A]">
                      {materialLabel(ev.material)}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-[#718277] tabular-nums">
                      {formatWeight(ev.weight_g)} ·{' '}
                      {ev.weight_method === 'load_cell_measured' ? 'ölçülmüş' : 'tahmini'}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-[#19372A] tabular-nums">
                      {formatCo2e(ev.estimated_co2e_avoided_g)}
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
