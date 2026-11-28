import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Target } from 'lucide-react';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { materialLabel, remainingTimeLabel } from '../../lib/formatters';
import type { MissionItem } from '../../types';

interface StudentMissionsProps {
  token: string;
}

export const StudentMissions: React.FC<StudentMissionsProps> = ({ token }) => {
  const [missions, setMissions] = useState<MissionItem[]>([]);
  const [filter, setFilter] = useState<'weekly' | 'monthly' | 'special'>('weekly');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .get<{ missions: MissionItem[] }>('/api/student/missions', token)
      .then((res) => setMissions(res.missions))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Görevler yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [token]);

  const filtered = missions.filter((m) => m.mission_type === filter);

  return (
    <div className="space-y-6 animate-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#19372A]">Görevler</h1>
          <p className="text-sm text-[#718277] mt-0.5">
            Haftalık, aylık ve özel okul hedeflerini tamamlayarak bonus Yeşil Puan kazanın.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white border border-[#DCE7DE] rounded-xl self-start">
          {(
            [
              { id: 'weekly', label: 'Haftalık' },
              { id: 'monthly', label: 'Aylık' },
              { id: 'special', label: 'Özel Etkinlik' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                filter === t.id
                  ? 'bg-[#178653] text-white'
                  : 'text-[#718277] hover:text-[#19372A]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <LoadingSkeleton rows={3} />
      ) : error ? (
        <ErrorBanner message={error} onRetry={load} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Bu kategoride aktif görev bulunmuyor"
          description="Diğer görev sekmelerini kontrol edebilir veya yönetici tarafından yeni görev eklenmesini bekleyebilirsiniz."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((m) => {
            const current = m.current_count || 0;
            const pct = Math.min(100, Math.round((current / m.target_count) * 100));
            const completed = Boolean(m.completed_at) || current >= m.target_count;
            return (
              <div
                key={m.id}
                className={`bg-white border rounded-2xl p-5 flex flex-col justify-between ${
                  completed ? 'border-[#29B56F]' : 'border-[#DCE7DE]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs text-[#718277] mb-2">
                    <span>
                      {m.scope === 'class' ? 'Sınıf Görevi' : 'Bireysel Görev'} ·{' '}
                      {materialLabel(m.target_material)}
                    </span>
                    <span className="font-semibold text-[#7866C6] tabular-nums">
                      +{m.bonus_points} Bonus Puan
                    </span>
                  </div>
                  <h2 className="font-display text-lg font-bold text-[#19372A]">{m.title}</h2>
                  <p className="text-sm text-[#718277] mt-1">{m.description}</p>
                </div>

                <div className="mt-5">
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-semibold text-[#19372A] tabular-nums">
                      İlerleme: {current} / {m.target_count}
                    </span>
                    <span className="tabular-nums font-semibold text-[#178653]">%{pct}</span>
                  </div>
                  <div className="h-2.5 w-full bg-[#F5F8F5] rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: completed ? '#29B56F' : '#178653',
                      }}
                    />
                  </div>

                  <div className="mt-3 flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 text-[#718277]">
                      <Clock className="w-3.5 h-3.5" />
                      {remainingTimeLabel(m.ends_at)}
                    </span>
                    {completed ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-[#178653]">
                        <CheckCircle2 className="w-4 h-4" />
                        Tamamlandı
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[#718277]">
                        <Target className="w-3.5 h-3.5" />
                        Devam ediyor
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
