import React from 'react';

export function ErrorPage({
  code,
  title,
  message,
  onHome,
}: {
  code: '403' | '404' | '500';
  title: string;
  message: string;
  onHome: () => void;
}) {
  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-20 flex justify-center">
      <div className="max-w-lg w-full bg-white border border-[#DDE4EE] rounded-xl p-8 text-center space-y-5">
        <div className="font-mono-num text-5xl font-bold text-[#FF6B1A]">{code}</div>
        <h1 className="font-display text-3xl font-extrabold uppercase text-[#0B1F3A]">{title}</h1>
        <p className="text-sm text-slate-600 leading-relaxed">{message}</p>
        <button
          type="button"
          onClick={onHome}
          className="px-6 py-3 min-h-[44px] rounded bg-[#0B1F3A] text-[#C6FF00] text-sm font-bold uppercase cursor-pointer"
        >
          Return Home
        </button>
      </div>
    </div>
  );
}
