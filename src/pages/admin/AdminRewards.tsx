import React, { useEffect, useState } from 'react';
import { Check, Gift, PackageCheck, Plus, X } from 'lucide-react';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatIstanbulDateTime } from '../../lib/formatters';
import type { RewardItem, RewardRedemption } from '../../types';

const STATUS_LABELS: Record<RewardRedemption['status'], string> = {
  pending: 'Onay Bekliyor',
  approved: 'Onaylandı',
  delivered: 'Teslim Edildi',
  rejected: 'Reddedildi (İade)',
};

export const AdminRewards: React.FC = () => {
  const [rewards, setRewards] = useState<RewardItem[]>([]);
  const [redemptions, setRedemptions] = useState<RewardRedemption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [pointsCost, setPointsCost] = useState(100);
  const [stock, setStock] = useState<string>('10');
  const [iconKey, setIconKey] = useState('gift');

  const [noteById, setNoteById] = useState<Record<string, string>>({});

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .get<{ rewards: RewardItem[]; redemptions: RewardRedemption[] }>('/api/admin/rewards')
      .then((res) => {
        setRewards(res.rewards);
        setRedemptions(res.redemptions);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Ödül verileri yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreateReward = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfoMsg(null);
    try {
      await api.post('/api/admin/rewards', {
        title: title.trim(),
        description: description.trim(),
        icon_key: iconKey,
        points_cost: pointsCost,
        stock: stock.trim() === '' ? null : Number(stock),
        is_active: true,
      });
      setTitle('');
      setDescription('');
      setInfoMsg('Yeni ödül kataloğa eklendi.');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ödül eklenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleReward = async (reward: RewardItem) => {
    try {
      await api.patch(`/api/admin/rewards/${reward.id}`, { is_active: !reward.is_active });
      setInfoMsg(`${reward.title} ${!reward.is_active ? 'aktif' : 'pasif'} yapıldı.`);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ödül güncellenemedi.');
    }
  };

  const handleRedemptionStatus = async (
    redemptionId: string,
    status: 'approved' | 'rejected' | 'delivered'
  ) => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/admin/redemptions/${redemptionId}`, {
        status,
        admin_note: noteById[redemptionId]?.trim() || null,
      });
      setInfoMsg(
        status === 'rejected'
          ? 'Talep reddedildi; öğrencinin puanı iade edildi ve stok güncellendi.'
          : `Talep durumu "${STATUS_LABELS[status]}" olarak güncellendi.`
      );
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Talep güncellenemedi.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-6 animate-page-enter">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#19372A]">Ödül Mağazası ve Talepler</h1>
        <p className="text-sm text-[#718277] mt-0.5">
          Öğrenci puanlarıyla talep edilen ödülleri yönetin. Reddedilen taleplerde puan otomatik iade edilir.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {infoMsg && (
        <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 text-sm text-[#19372A]">
          {infoMsg}
        </div>
      )}

      {/* Ödül Talepleri Kuyruğu */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#19372A]">
          Öğrenci Ödül Talepleri ({redemptions.length})
        </h2>
        {redemptions.length === 0 ? (
          <EmptyState
            title="Henüz ödül talebi yok"
            description="Öğrenciler mağazadan puanlarıyla ödül talep ettiğinde burada listelenir."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7DE] text-xs text-[#718277]">
                  <th className="py-2 pr-3 font-medium">Tarih</th>
                  <th className="py-2 pr-3 font-medium">Öğrenci / Sınıf</th>
                  <th className="py-2 pr-3 font-medium">Ödül</th>
                  <th className="py-2 pr-3 font-medium text-right">Puan</th>
                  <th className="py-2 pr-3 font-medium">Durum / Not</th>
                  <th className="py-2 text-right font-medium">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7DE]/60">
                {redemptions.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 pr-3 text-xs text-[#718277] tabular-nums whitespace-nowrap">
                      {formatIstanbulDateTime(r.created_at)}
                    </td>
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-[#19372A]">{r.student_name || 'Öğrenci'}</div>
                      <div className="text-xs text-[#718277]">{r.class_name || '—'}</div>
                    </td>
                    <td className="py-3 pr-3 font-medium text-[#19372A]">{r.reward_title || r.reward_id}</td>
                    <td className="py-3 pr-3 text-right font-bold tabular-nums">{r.points_spent}</td>
                    <td className="py-3 pr-3 text-xs">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-lg font-semibold ${
                          r.status === 'delivered'
                            ? 'bg-[#E8F5EC] text-[#178653]'
                            : r.status === 'rejected'
                              ? 'bg-[#D95757]/10 text-[#D95757]'
                              : r.status === 'approved'
                                ? 'bg-[#347FCB]/15 text-[#347FCB]'
                                : 'bg-[#E9A23B]/15 text-[#B47412]'
                        }`}
                      >
                        {STATUS_LABELS[r.status]}
                      </span>
                      {(r.status === 'pending' || r.status === 'approved') && (
                        <input
                          type="text"
                          aria-label="Yönetici teslim notu"
                          placeholder="Not (isteğe bağlı)"
                          value={noteById[r.id] ?? ''}
                          onChange={(e) => setNoteById((p) => ({ ...p, [r.id]: e.target.value }))}
                          className="mt-1.5 w-full max-w-[180px] px-2 py-1 rounded-lg border border-[#DCE7DE] bg-[#F5F8F5] text-xs block"
                        />
                      )}
                      {r.admin_note && (
                        <div className="text-[11px] text-[#718277] mt-1">Not: {r.admin_note}</div>
                      )}
                    </td>
                    <td className="py-3 text-right whitespace-nowrap space-x-1.5">
                      {r.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRedemptionStatus(r.id, 'approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#178653] text-white text-xs font-semibold"
                          >
                            <Check className="w-3.5 h-3.5" /> Onayla
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRedemptionStatus(r.id, 'rejected')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D95757]/40 text-[#D95757] text-xs font-semibold"
                          >
                            <X className="w-3.5 h-3.5" /> Reddet
                          </button>
                        </>
                      )}
                      {r.status === 'approved' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRedemptionStatus(r.id, 'delivered')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#123E2C] text-white text-xs font-semibold"
                        >
                          <PackageCheck className="w-3.5 h-3.5" /> Teslim Edildi
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Yeni Ödül Ekleme */}
      <form
        onSubmit={handleCreateReward}
        className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4"
      >
        <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
          <Plus className="w-4 h-4 text-[#178653]" /> Yeni Ödül Ekle
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="rw-title" className="block text-xs font-semibold mb-1">
              Ödül Adı
            </label>
            <input
              id="rw-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Geri Dönüşüm Defteri"
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            />
          </div>
          <div>
            <label htmlFor="rw-cost" className="block text-xs font-semibold mb-1">
              Gerekli Puan
            </label>
            <input
              id="rw-cost"
              type="number"
              min={1}
              required
              value={pointsCost}
              onChange={(e) => setPointsCost(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="rw-stock" className="block text-xs font-semibold mb-1">
              Stok (Boş bırakılırsa sınırsız)
            </label>
            <input
              id="rw-stock"
              type="number"
              min={0}
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="rw-icon" className="block text-xs font-semibold mb-1">
              Simge
            </label>
            <select
              id="rw-icon"
              value={iconKey}
              onChange={(e) => setIconKey(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            >
              <option value="gift">Hediye</option>
              <option value="book">Kitap / Kırtasiye</option>
              <option value="sprout">Fidan / Doğa</option>
              <option value="award">Sertifika / Rozet</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="rw-desc" className="block text-xs font-semibold mb-1">
            Açıklama
          </label>
          <input
            id="rw-desc"
            type="text"
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Okul kantininden veya çevre kulübünden teslim alınır."
            className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-xs font-semibold disabled:opacity-60"
        >
          Ödülü Kaydet
        </button>
      </form>

      {/* Katalog */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {rewards.map((rw) => (
          <div
            key={rw.id}
            className={`bg-white border border-[#DCE7DE] rounded-2xl p-5 flex flex-col justify-between gap-3 ${
              !rw.is_active ? 'opacity-65' : ''
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Gift className="w-4 h-4 text-[#7866C6] shrink-0" />
                  <h3 className="font-display font-bold text-sm text-[#19372A]">{rw.title}</h3>
                </div>
                <span className="font-mono-tabular text-xs font-bold text-[#178653]">
                  {rw.points_cost} Puan
                </span>
              </div>
              <p className="text-xs text-[#718277] mt-1.5">{rw.description}</p>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-[#DCE7DE] text-xs">
              <span className="text-[#718277] tabular-nums">
                Stok: {rw.stock === null ? 'Sınırsız' : `${rw.stock} adet`}
              </span>
              <button
                type="button"
                onClick={() => handleToggleReward(rw)}
                className="px-3 py-1.5 rounded-lg border border-[#DCE7DE] font-semibold text-[#19372A]"
              >
                {rw.is_active ? 'Pasife Al' : 'Aktifleştir'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
