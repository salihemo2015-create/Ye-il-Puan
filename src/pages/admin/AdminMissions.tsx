import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatIstanbulDate, materialLabel } from '../../lib/formatters';
import type { MaterialType, MissionItem } from '../../types';

export const AdminMissions: React.FC = () => {
  const [missions, setMissions] = useState<MissionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [missionType, setMissionType] = useState<'weekly' | 'monthly' | 'special'>('weekly');
  const [scope, setScope] = useState<'individual' | 'class'>('individual');
  const [targetMaterial, setTargetMaterial] = useState<'any' | MaterialType>('pet');
  const [targetCount, setTargetCount] = useState(5);
  const [bonusPoints, setBonusPoints] = useState(20);
  const [daysDuration, setDaysDuration] = useState(7);

  const load = () => {
    setLoading(true);
    api
      .get<{ missions: MissionItem[] }>('/api/admin/missions')
      .then((res) => setMissions(res.missions))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Görevler yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const now = new Date();
    const ends = new Date(now.getTime() + daysDuration * 86400_000);
    try {
      await api.post('/api/admin/missions', {
        title: title.trim(),
        description: description.trim(),
        mission_type: missionType,
        scope,
        target_material: targetMaterial,
        target_count: targetCount,
        bonus_points: bonusPoints,
        class_id: null,
        starts_at: now.toISOString(),
        ends_at: ends.toISOString(),
        is_active: true,
      });
      setTitle('');
      setDescription('');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Görev eklenemedi.');
    }
  };

  const handleToggle = async (m: MissionItem) => {
    try {
      await api.patch(`/api/admin/missions/${m.id}`, { is_active: !m.is_active });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Güncellenemedi.');
    }
  };

  if (loading) return <LoadingSkeleton rows={3} />;

  return (
    <div className="space-y-6 animate-page-enter">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#19372A]">Görev Yönetimi</h1>
        <p className="text-sm text-[#718277] mt-0.5">
          Haftalık, aylık ve özel ödüllü görevleri oluşturun. Bonus puanlar yalnızca bir kez verilir.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      <form onSubmit={handleCreate} className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-3">
        <h2 className="font-display text-sm font-bold text-[#19372A]">Yeni Görev Oluştur</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <input
            type="text"
            required
            placeholder="Görev başlığı"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
          />
          <input
            type="text"
            required
            placeholder="Kısa açıklama"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
          />
          <select
            value={missionType}
            onChange={(e) => setMissionType(e.target.value as 'weekly' | 'monthly' | 'special')}
            className="px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
          >
            <option value="weekly">Haftalık</option>
            <option value="monthly">Aylık</option>
            <option value="special">Özel Etkinlik</option>
          </select>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as 'individual' | 'class')}
            className="px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
          >
            <option value="individual">Bireysel</option>
            <option value="class">Sınıf Kapsamı</option>
          </select>
          <select
            value={targetMaterial}
            onChange={(e) => setTargetMaterial(e.target.value as 'any' | MaterialType)}
            className="px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
          >
            <option value="any">Tüm Malzemeler</option>
            <option value="pet">PET Şişe</option>
            <option value="glass">Cam</option>
            <option value="metal">Metal Kutu</option>
          </select>
          <input
            type="number"
            min={1}
            value={targetCount}
            onChange={(e) => setTargetCount(Number(e.target.value))}
            placeholder="Hedef Adet"
            className="px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
          />
          <input
            type="number"
            min={0}
            value={bonusPoints}
            onChange={(e) => setBonusPoints(Number(e.target.value))}
            placeholder="Bonus Puan"
            className="px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
          />
          <div className="flex gap-2">
            <input
              type="number"
              min={1}
              max={365}
              value={daysDuration}
              onChange={(e) => setDaysDuration(Number(e.target.value))}
              title="Süre (gün)"
              className="w-20 px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-[#178653] text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" /> Ekle
            </button>
          </div>
        </div>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {missions.map((m) => (
          <div key={m.id} className="bg-white border border-[#DCE7DE] rounded-2xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between text-xs text-[#718277] mb-1">
                <span>
                  {m.mission_type === 'weekly' ? 'Haftalık' : m.mission_type === 'monthly' ? 'Aylık' : 'Özel'} ·{' '}
                  {materialLabel(m.target_material)}
                </span>
                <span className="font-bold text-[#7866C6]">+{m.bonus_points} P</span>
              </div>
              <h3 className="font-display font-bold text-base text-[#19372A]">{m.title}</h3>
              <p className="text-xs text-[#718277] mt-1">{m.description}</p>
              <div className="text-xs text-[#718277] mt-2 tabular-nums">
                Hedef: {m.target_count} adet · Bitiş: {formatIstanbulDate(m.ends_at)}
              </div>
            </div>
            <div className="mt-4 pt-3 border-t border-[#DCE7DE] flex items-center justify-between">
              <span className="text-xs font-semibold">{m.is_active ? 'Aktif' : 'Pasif'}</span>
              <button
                type="button"
                onClick={() => handleToggle(m)}
                className="px-3 py-1.5 rounded-lg border border-[#DCE7DE] text-xs font-semibold"
              >
                {m.is_active ? 'Pasife Al' : 'Aktifleştir'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
