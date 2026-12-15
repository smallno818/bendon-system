'use client';
import React, { useState, useEffect } from 'react';

type Props = {
  endTime: string | null;
  isExpired: boolean;
};

function formatTimeLeft(endTime: string | null): string {
  if (!endTime) return '計算中...';
  const diff = new Date(endTime).getTime() - Date.now();
  if (diff <= 0) return '🔴 已結單';

  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  const secs = Math.floor((diff % (1000 * 60)) / 1000);

  if (days > 0) {
    return `⏳ 倒數：${days}天 ${hours}時 ${mins}分 ${secs}秒`;
  }
  return `⏳ 倒數：${hours}時 ${mins}分 ${secs}秒`;
}

export function CountdownTimer({ endTime, isExpired }: Props) {
  const [timeLeft, setTimeLeft] = useState<string>(() => formatTimeLeft(endTime));

  useEffect(() => {
    setTimeLeft(formatTimeLeft(endTime));
    if (!endTime) return;

    const timer = setInterval(() => {
      setTimeLeft(formatTimeLeft(endTime));
    }, 1000);

    return () => clearInterval(timer);
  }, [endTime]);

  return (
    <div className={`px-6 py-2 rounded-full text-base font-bold shadow-lg backdrop-blur-md transition-colors ${isExpired ? 'bg-red-600/90' : 'bg-yellow-500/90 text-yellow-900'}`}>
      {isExpired ? '🔴 已結單' : (timeLeft || '計算中...')}
    </div>
  );
}
