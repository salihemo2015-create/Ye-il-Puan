import React, { useEffect, useState } from 'react';
import { Check, CreditCard, Search, ShieldOff, X } from 'lucide-react';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatIstanbulDateTime, rfidStatusLabel } from '../../lib/formatters';
import type { AdminStudentRow, ClassItem } from '../../types';

interface PendingRfidRow {
  id: string;
  user_id: string;
  uid_masked: string;
  status: string;
  created_at: string;
  full_name: string;
  email: string;
  class_name: string;
}

export const AdminStudentsRfid: React.FC = () => {
  const [students, setStudents] = useState<AdminStudentRow[]>([]);
  const [pending, setPending] = useState<PendingRfidRow[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Manuel puan düzeltme ve RFID reddetme modalları
  const [adjustTarget, setAdjustTarget] = useState<AdminStudentRow | null>(null);
  const [adjustDelta, setAdjustDelta] = useState<number>(10);
  const [adjustReason, setAdjustReason] = useState('');
  const [rejectTarget, setRejectTarget] = useState<PendingRfidRow | null>(null);
  const [rejectReason, setRejectReason] = useState('Kart okul okuyucusunda doğrulanamadı');
  const [busy, setBusy] = useState(false);

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      api.get<{ students: AdminStudentRow[] }>('/api/admin/students'),
      api.get<{ pending: PendingRfidRow[] }>('/api/admin/rfid/pending'),
      api.get<{ classes: ClassItem[] }>('/api/admin/classes'),
    ])
      .then(([st, rf, cl]) => {
        setStudents(st.students);
        setPending(rf.pending);
        setClasses(cl.classes);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Öğrenci verileri yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleApprove = async (cardId: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/admin/rfid/${cardId}/approve`);
      setInfoMsg('RFID kart onaylandı.');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Onay başarısız.');
    } finally {
      setBusy(false);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const reason = rejectReason.trim();
    if (reason.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/admin/rfid/${rejectTarget.id}/reject`, { reason });
      setInfoMsg('RFID kart başvurusu reddedildi.');
      setRejectTarget(null);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Reddetme başarısız.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (cardId: string) => {
    setBusy(true);
    try {
      await api.post(`/api/admin/rfid/${cardId}/revoke`, { reason: 'Yönetici tarafından iptal edildi' });
      setInfoMsg('Kart iptal edildi.');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'İptal başarısız.');
    } finally {
      setBusy(false);
    }
  };

  const handleClassChange = async (userId: string, classId: string) => {
    try {
      await api.patch(`/api/admin/students/${userId}`, { class_id: classId || null });
      setInfoMsg('Öğrenci sınıfı güncellendi.');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sınıf güncellenemedi.');
    }
  };

  const handleToggleActive = async (st: AdminStudentRow) => {
    try {
      await api.patch(`/api/admin/students/${st.id}`, { is_active: !st.is_active });
      setInfoMsg(`${st.full_name} hesabı ${!st.is_active ? 'aktif' : 'pasif'} yapıldı.`);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Hesap durumu güncellenemedi.');
    }
  };

  const handleSubmitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/admin/students/${adjustTarget.id}`, {
        point_adjustment: adjustDelta,
        adjustment_reason: adjustReason.trim(),
      });
      setInfoMsg(`${adjustTarget.full_name} için ${adjustDelta > 0 ? '+' : ''}${adjustDelta} puan düzeltmesi işlendi.`);
      setAdjustTarget(null);
      setAdjustReason('');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Puan düzeltmesi başarısız.');
    } finally {
      setBusy(false);
    }
  };

  const filtered = students.filter((s) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      s.full_name.toLowerCase().includes(q) ||
      s.email.toLowerCase().includes(q) ||
      (s.class_name || '').toLowerCase().includes(q)
    );
  });

  if (loading) return <LoadingSkeleton rows={3} />;

  return (
    <div className="space-y-6 animate-page-enter">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#19372A]">Öğrenciler ve RFID Yönetimi</h1>
        <p className="text-sm text-[#718277] mt-0.5">
          Kayıt başvurularını onaylayın, RFID kart eşleşmelerini yönetin ve gerekçeli puan düzeltmesi yapın.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {infoMsg && (
        <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 text-sm text-[#19372A]">
          {infoMsg}
        </div>
      )}

      {/* Onay Bekleyen RFID Kartları */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-[#E9A23B]" />
            Onay Bekleyen RFID Kart Başvuruları ({pending.length})
          </h2>
        </div>

        {pending.length === 0 ? (
          <p className="text-sm text-[#718277]">Şu anda onay bekleyen RFID kart başvurusu bulunmuyor.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pending.map((item) => (
              <div
                key={item.id}
                className="p-4 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <div className="font-semibold text-sm text-[#19372A]">{item.full_name}</div>
                  <div className="text-xs text-[#718277]">
                    {item.class_name} · {item.email}
                  </div>
                  <div className="text-xs font-mono-tabular text-[#123E2C] mt-1">
                    UID: {item.uid_masked} · {formatIstanbulDateTime(item.created_at)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleApprove(item.id)}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-xs font-semibold"
                  >
                    <Check className="w-3.5 h-3.5" /> Onayla
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setRejectTarget(item);
                      setRejectReason('Kart okul okuyucusunda doğrulanamadı');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-[#D95757]/40 text-[#D95757] text-xs font-semibold"
                  >
                    <X className="w-3.5 h-3.5" /> Reddet
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Tüm Öğrenciler Tablosu */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-display text-base font-bold text-[#19372A]">
            Kayıtlı Öğrenciler ({filtered.length})
          </h2>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-[#718277] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ad, e-posta veya sınıf ara..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-xs"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState title="Öğrenci bulunamadı" description="Kayıtlı öğrenci olduğunda veya arama filtresini temizlediğinizde burada listelenir." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7DE] text-xs text-[#718277]">
                  <th className="py-2 pr-3 font-medium">Öğrenci</th>
                  <th className="py-2 pr-3 font-medium">Sınıf</th>
                  <th className="py-2 pr-3 font-medium">RFID Kart</th>
                  <th className="py-2 pr-3 font-medium text-right">Atık</th>
                  <th className="py-2 pr-3 font-medium text-right">Bakiye</th>
                  <th className="py-2 text-right font-medium">İşlemler</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7DE]/60">
                {filtered.map((st) => (
                  <tr key={st.id} className={!st.is_active ? 'opacity-60' : ''}>
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-[#19372A]">{st.full_name}</div>
                      <div className="text-xs text-[#718277]">{st.email}</div>
                    </td>
                    <td className="py-3 pr-3">
                      <select
                        aria-label={`${st.full_name} sınıfı`}
                        value={st.class_id || ''}
                        onChange={(e) => handleClassChange(st.id, e.target.value)}
                        className="px-2 py-1.5 rounded-lg border border-[#DCE7DE] bg-[#F5F8F5] text-xs"
                      >
                        <option value="">Sınıfsız</option>
                        {classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 pr-3 text-xs">
                      {st.rfid_card ? (
                        <div>
                          <span className="font-mono-tabular font-semibold">{st.rfid_card.uid_masked}</span> ·{' '}
                          <span>{rfidStatusLabel(st.rfid_card.status)}</span>
                          {st.rfid_card.status === 'approved' && (
                            <button
                              type="button"
                              onClick={() => handleRevoke(st.rfid_card!.id)}
                              className="ml-2 text-[#D95757] hover:underline inline-flex items-center gap-0.5"
                            >
                              <ShieldOff className="w-3 h-3" /> İptal Et
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#718277]">Kart yok</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-right tabular-nums">{st.total_items}</td>
                    <td className="py-3 pr-3 text-right tabular-nums font-bold text-[#178653]">{st.balance}</td>
                    <td className="py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustTarget(st);
                          setAdjustDelta(10);
                          setAdjustReason('');
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#E8F5EC] text-[#123E2C] text-xs font-semibold hover:bg-[#DCE7DE]"
                      >
                        Puan Düzelt
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleActive(st)}
                        className="px-2.5 py-1.5 rounded-lg border border-[#DCE7DE] text-xs font-semibold text-[#19372A]"
                      >
                        {st.is_active ? 'Pasife Al' : 'Aktifleştir'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Manuel Puan Düzeltme Formu */}
      {adjustTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitAdjustment}
            className="bg-white border border-[#DCE7DE] rounded-2xl p-6 max-w-md w-full space-y-4"
          >
            <h3 className="font-display text-lg font-bold text-[#19372A]">
              Puan Defteri Düzeltmesi — {adjustTarget.full_name}
            </h3>
            <p className="text-xs text-[#718277]">
              Geçmiş kayıt silinmez; muhasebe defterine yeni bir yönetici işlem satırı eklenir.
            </p>
            <div>
              <label htmlFor="adj-delta" className="block text-xs font-semibold mb-1">
                Puan Farkı (+ veya -)
              </label>
              <input
                id="adj-delta"
                type="number"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="adj-reason" className="block text-xs font-semibold mb-1">
                Zorunlu Gerekçe
              </label>
              <input
                id="adj-reason"
                type="text"
                required
                minLength={3}
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="Örn. Okul geri dönüşüm etkinliği katkısı"
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 rounded-xl border border-[#DCE7DE] text-xs font-semibold"
              >
                İptal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-[#178653] text-white text-xs font-semibold"
              >
                Deftere İşle
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RFID Reddetme Gerekçesi Modalı */}
      {rejectTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRejectSubmit}
            className="bg-white border border-[#DCE7DE] rounded-2xl p-6 max-w-md w-full space-y-4"
          >
            <h3 className="font-display text-lg font-bold text-[#19372A]">
              RFID Kart Başvurusunu Reddet — {rejectTarget.full_name}
            </h3>
            <p className="text-xs text-[#718277]">
              UID {rejectTarget.uid_masked} için öğrencinin panelinde görünecek reddetme gerekçesini girin.
            </p>
            <div>
              <label htmlFor="rfid-reject-reason" className="block text-xs font-semibold mb-1">
                Reddetme Gerekçesi
              </label>
              <input
                id="rfid-reject-reason"
                type="text"
                required
                minLength={2}
                maxLength={200}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 rounded-xl border border-[#DCE7DE] text-xs font-semibold"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-[#D95757] text-white text-xs font-semibold"
              >
                Başvuruyu Reddet
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
