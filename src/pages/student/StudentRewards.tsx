import React, { useEffect, useState } from 'react';
import { CheckCircle2, Coins, Gift } from 'lucide-react';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatIstanbulDateTime, formatNumberTR } from '../../lib/formatters';
import type { RewardItem, RewardRedemption } from '../../types';

const STATUS_LABELS: Record<string, string> = {
  pending: 'Onay Bekliyor',
  approved: 'Onaylandı (Teslime Hazır)',
  delivered: 'Teslim Edildi',
  rejected: 'Reddedildi (Puan İade Edildi)',
};

export const StudentRewards: React.FC<{ token: string; onBalanceChange?: () => void }> = ({
  token,
  onBalanceChange,
}) => {
  const [balance, setBalance] = useState(0);
  const [rewards, setRewards] = useState<RewardItem[]>([]);
  const [redemptions, setRedemptions] = useState<RewardRedemption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .get<{ balance: number; rewards: RewardItem[]; redemptions: RewardRedemption[] }>(
        '/api/student/rewards',
        token
      )
      .then((res) => {
        setBalance(res.balance);
        setRewards(res.rewards);
        setRedemptions(res.redemptions);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Ödül mağazası yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [token]);

  const handleRedeem = async (reward: RewardItem) => {
    setBusyId(reward.id);
    setError(null);
    setActionMsg(null);
    try {
      const res = await api.post<{ new_balance: number }>(
        `/api/student/rewards/${reward.id}/redeem`,
        {},
        token
      );
      setBalance(res.new_balance);
      setActionMsg(`"${reward.title}" ödül talebiniz alındı ve onay kuyruğuna eklendi.`);
      load();
      onBalanceChange?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ödül talebi oluşturulamadı.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6 animate-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#19372A]">Ödül Mağazası</h1>
          <p className="text-sm text-[#718277] mt-0.5">
            Biriktirdiğiniz Yeşil Puanlar ile okul içi gerçek ödüller talep edebilirsiniz.
          </p>
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl px-5 py-3 flex items-center gap-3 self-start">
          <Coins className="w-5 h-5 text-[#F2B84B]" />
          <div>
            <div className="text-[11px] text-[#718277]">Kullanılabilir Bakiye</div>
            <div className="font-display text-xl font-bold text-[#19372A] tabular-nums">
              {formatNumberTR(balance, 0)} Puan
            </div>
          </div>
        </div>
      </div>

      {actionMsg && (
        <div className="p-4 rounded-2xl bg-[#E8F5EC] border border-[#29B56F]/40 flex items-center gap-2.5 text-sm text-[#19372A]">
          <CheckCircle2 className="w-4 h-4 text-[#178653] shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={3} />
      ) : error ? (
        <ErrorBanner message={error} onRetry={load} />
      ) : rewards.length === 0 ? (
        <EmptyState title="Henüz ödül tanımlanmadı" description="Yönetici ödül eklediğinde burada görünecektir." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {rewards.map((rw) => {
            const missing = Math.max(0, rw.points_cost - balance);
            const outOfStock = rw.stock !== null && rw.stock <= 0;
            const disabled = missing > 0 || outOfStock || busyId === rw.id;

            return (
              <div
                key={rw.id}
                className="bg-white border border-[#DCE7DE] rounded-2xl p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="w-10 h-10 rounded-xl bg-[#E8F5EC] text-[#178653] flex items-center justify-center">
                      <Gift className="w-5 h-5" />
                    </div>
                    <span className="font-display text-lg font-bold text-[#178653] tabular-nums">
                      {rw.points_cost} Puan
                    </span>
                  </div>
                  <h2 className="font-display text-base font-bold text-[#19372A]">{rw.title}</h2>
                  <p className="text-xs text-[#718277] mt-1 leading-relaxed">{rw.description}</p>
                  <p className="text-xs text-[#718277] mt-3 tabular-nums">
                    Stok: {rw.stock === null ? 'Sınırsız' : `${rw.stock} adet`}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => handleRedeem(rw)}
                  className={`mt-5 w-full py-2.5 px-4 rounded-xl text-xs font-semibold transition-colors ${
                    disabled
                      ? 'bg-[#F5F8F5] text-[#718277] border border-[#DCE7DE] cursor-not-allowed'
                      : 'bg-[#178653] hover:bg-[#123E2C] text-white'
                  }`}
                >
                  {busyId === rw.id
                    ? 'Talep Oluşturuluyor...'
                    : outOfStock
                      ? 'Stok Tükendi'
                      : missing > 0
                        ? `Yetersiz Bakiye (${missing} puan daha gerekli)`
                        : 'Ödül Talep Et'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Talep Geçmişi */}
      <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
        <h2 className="font-display text-base font-bold text-[#19372A] mb-3">Ödül Talep Geçmişim</h2>
        {redemptions.length === 0 ? (
          <p className="text-sm text-[#718277]">Henüz ödül talebiniz bulunmuyor.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7DE] text-xs text-[#718277]">
                  <th className="py-2 pr-4 font-medium">Tarih</th>
                  <th className="py-2 pr-4 font-medium">Ödül</th>
                  <th className="py-2 pr-4 font-medium">Harcanan Puan</th>
                  <th className="py-2 font-medium">Durum</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7DE]/60">
                {redemptions.map((rd) => (
                  <tr key={rd.id}>
                    <td className="py-2.5 pr-4 text-xs text-[#718277] tabular-nums whitespace-nowrap">
                      {formatIstanbulDateTime(rd.created_at)}
                    </td>
                    <td className="py-2.5 pr-4 font-semibold text-[#19372A]">{rd.reward_title}</td>
                    <td className="py-2.5 pr-4 tabular-nums text-[#19372A]">-{rd.points_spent} P</td>
                    <td className="py-2.5 text-xs font-medium text-[#19372A]">
                      {STATUS_LABELS[rd.status] || rd.status}
                      {rd.admin_note ? ` · ${rd.admin_note}` : ''}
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
