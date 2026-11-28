import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import type { ClassItem, DeviceConfig, RankingMode } from '../../types';

export const AdminClasses: React.FC = () => {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [rankingMode, setRankingMode] = useState<RankingMode>('avg_per_student');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [gradeLevel, setGradeLevel] = useState('9. Sınıf');
  const [capacity, setCapacity] = useState(28);
  const [targetItems, setTargetItems] = useState(200);

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      api.get<{ classes: ClassItem[] }>('/api/admin/classes'),
      api.get<{ config: DeviceConfig }>('/api/admin/device-config'),
    ])
      .then(([cl, cfg]) => {
        setClasses(cl.classes);
        setRankingMode(cfg.config.ranking_mode);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Sınıflar yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/api/admin/classes', {
        name: name.trim(),
        grade_level: gradeLevel.trim(),
        student_capacity: capacity,
        target_items: targetItems,
      });
      setName('');
      setInfo('Yeni sınıf oluşturuldu.');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sınıf eklenemedi.');
    }
  };

  const handleToggle = async (cls: ClassItem) => {
    try {
      await api.patch(`/api/admin/classes/${cls.id}`, { is_active: !cls.is_active });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Durum güncellenemedi.');
    }
  };

  const handleRankingModeChange = async (mode: RankingMode) => {
    try {
      await api.patch('/api/admin/device-config', { ranking_mode: mode });
      setRankingMode(mode);
      setInfo('Sınıf yarışması sıralama ölçütü güncellendi.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sıralama modu güncellenemedi.');
    }
  };

  if (loading) return <LoadingSkeleton rows={3} />;

  return (
    <div className="space-y-6 animate-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#19372A]">Sınıf Yönetimi</h1>
          <p className="text-sm text-[#718277] mt-0.5">
            Okul sınıflarını, öğrenci mevcutlarını ve dönem atık hedeflerini yönetin.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white border border-[#DCE7DE] rounded-xl self-start">
          <button
            type="button"
            onClick={() => handleRankingModeChange('avg_per_student')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
              rankingMode === 'avg_per_student' ? 'bg-[#178653] text-white' : 'text-[#718277]'
            }`}
          >
            Öğrenci Başına Ortalama
          </button>
          <button
            type="button"
            onClick={() => handleRankingModeChange('total_points')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
              rankingMode === 'total_points' ? 'bg-[#178653] text-white' : 'text-[#718277]'
            }`}
          >
            Toplam Puan
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {info && <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 text-sm">{info}</div>}

      <form onSubmit={handleCreate} className="bg-white border border-[#DCE7DE] rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
        <div>
          <label htmlFor="cls-name" className="block text-xs font-semibold mb-1">Sınıf Adı</label>
          <input
            id="cls-name"
            type="text"
            required
            placeholder="11-B"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
          />
        </div>
        <div>
          <label htmlFor="cls-grade" className="block text-xs font-semibold mb-1">Kademe</label>
          <input
            id="cls-grade"
            type="text"
            required
            value={gradeLevel}
            onChange={(e) => setGradeLevel(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
          />
        </div>
        <div>
          <label htmlFor="cls-cap" className="block text-xs font-semibold mb-1">Mevcut</label>
          <input
            id="cls-cap"
            type="number"
            min={1}
            required
            value={capacity}
            onChange={(e) => setCapacity(Number(e.target.value))}
            className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
          />
        </div>
        <div>
          <label htmlFor="cls-target" className="block text-xs font-semibold mb-1">Dönem Hedefi (adet)</label>
          <input
            id="cls-target"
            type="number"
            min={1}
            required
            value={targetItems}
            onChange={(e) => setTargetItems(Number(e.target.value))}
            className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
          />
        </div>
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-xs font-semibold"
        >
          <Plus className="w-4 h-4" /> Sınıf Ekle
        </button>
      </form>

      <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5 overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-[#DCE7DE] text-xs text-[#718277]">
              <th className="py-2 pr-4 font-medium">Sınıf</th>
              <th className="py-2 pr-4 font-medium">Kademe</th>
              <th className="py-2 pr-4 font-medium text-right">Mevcut</th>
              <th className="py-2 pr-4 font-medium text-right">Dönem Hedefi</th>
              <th className="py-2 pr-4 font-medium">Durum</th>
              <th className="py-2 text-right font-medium">İşlem</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE7DE]/60">
            {classes.map((c) => (
              <tr key={c.id}>
                <td className="py-3 pr-4 font-bold text-[#19372A]">{c.name}</td>
                <td className="py-3 pr-4 text-xs text-[#718277]">{c.grade_level}</td>
                <td className="py-3 pr-4 text-right tabular-nums">{c.student_capacity}</td>
                <td className="py-3 pr-4 text-right tabular-nums">{c.target_items} atık</td>
                <td className="py-3 pr-4 text-xs font-semibold">{c.is_active ? 'Aktif' : 'Pasif'}</td>
                <td className="py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleToggle(c)}
                    className="px-3 py-1.5 rounded-lg border border-[#DCE7DE] text-xs font-semibold"
                  >
                    {c.is_active ? 'Pasife Al' : 'Aktifleştir'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
