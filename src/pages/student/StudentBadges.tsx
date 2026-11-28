import React, { useEffect, useState } from 'react';
import { CheckCircle2, Lock } from 'lucide-react';
import { BadgeIcon } from '../../components/BadgeIcon';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatIstanbulDate } from '../../lib/formatters';
import type { BadgeItem } from '../../types';

export const StudentBadges: React.FC<{ token: string }> = ({ token }) => {
  const [badges, setBadges] = useState<BadgeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .get<{ badges: BadgeItem[] }>('/api/student/badges', token)
      .then((res) => setBadges(res.badges))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Rozetler yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [token]);

  const earnedCount = badges.filter((b) => b.earned).length;

  return (
    <div className="space-y-6 animate-page-enter">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#19372A]">Rozetlerim</h1>
        <p className="text-sm text-[#718277] mt-0.5 tabular-nums">
          {earnedCount} / {badges.length} rozet açıldı. Her rozet otomatik olarak yalnızca bir kez verilir.
        </p>
      </div>

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : error ? (
        <ErrorBanner message={error} onRetry={load} />
      ) : badges.length === 0 ? (
        <EmptyState title="Tanımlı rozet bulunmuyor" description="Yönetici tarafından aktif rozet eklendiğinde burada listelenecektir." />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {badges.map((b) => (
            <div
              key={b.id}
              className={`bg-white border rounded-2xl p-5 flex items-start gap-4 ${
                b.earned ? 'border-[#29B56F]/60' : 'border-[#DCE7DE]'
              }`}
            >
              <BadgeIcon iconKey={b.icon_key} earned={Boolean(b.earned)} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display font-bold text-base text-[#19372A] truncate">
                    {b.title}
                  </h2>
                  {b.earned ? (
                    <CheckCircle2 className="w-4 h-4 text-[#29B56F] shrink-0" />
                  ) : (
                    <Lock className="w-4 h-4 text-[#718277] shrink-0" />
                  )}
                </div>
                <p className="text-xs text-[#718277] mt-1 leading-relaxed">{b.description}</p>
                <div className="mt-3 text-[11px] font-medium text-[#718277]">
                  {b.earned && b.awarded_at
                    ? `Kazanıldı: ${formatIstanbulDate(b.awarded_at)}`
                    : `Hedef eşik: ${b.threshold}`}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
