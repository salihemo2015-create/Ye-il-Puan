import React from 'react';
import { Award, Calendar, Droplets, Leaf, Shield, Sparkles, Sprout, Trophy } from 'lucide-react';

interface BadgeIconProps {
  iconKey: string;
  earned?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export const BadgeIcon: React.FC<BadgeIconProps> = ({ iconKey, earned = true, size = 'md' }) => {
  const dims = size === 'sm' ? 'w-9 h-9' : size === 'lg' ? 'w-14 h-14' : 'w-11 h-11';
  const iconDims = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-7 h-7' : 'w-5 h-5';

  const iconMap: Record<string, React.ReactNode> = {
    sprout: <Sprout className={iconDims} />,
    leaf: <Leaf className={iconDims} />,
    award: <Award className={iconDims} />,
    sparkles: <Sparkles className={iconDims} />,
    droplets: <Droplets className={iconDims} />,
    shield: <Shield className={iconDims} />,
    calendar: <Calendar className={iconDims} />,
    trophy: <Trophy className={iconDims} />,
  };

  return (
    <div
      className={`${dims} rounded-2xl flex items-center justify-center shrink-0 border transition-colors ${
        earned
          ? 'bg-[#E8F5EC] border-[#29B56F]/40 text-[#178653]'
          : 'bg-[#F5F8F5] border-[#DCE7DE] text-[#718277] opacity-60'
      }`}
    >
      {iconMap[iconKey] || <Award className={iconDims} />}
    </div>
  );
};
