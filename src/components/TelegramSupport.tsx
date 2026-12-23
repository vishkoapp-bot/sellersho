import React from 'react';
import { ArrowUpLeft } from 'lucide-react';

const phone = '09331796649';
const displayPhone = phone.replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);

export function TelegramSupport() {
  return (
    <a
      href={`https://t.me/+98${phone.slice(1)}`}
      target="_blank"
      rel="noopener noreferrer"
      dir="rtl"
      className="!flex w-full min-h-[44px] flex-wrap items-center justify-center gap-2 bg-[#103e33] px-2 py-1 text-sm font-bold !text-white no-underline hover:bg-[#195441] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
    >
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="12" fill="#229ED9" />
        <path fill="white" d="M5 11.6 17.8 6.5c.8-.3 1.2.1 1 1l-2 10.1c-.2.9-.7 1-1.4.5l-4.1-3c-.6-.4-.5-.8 0-1.3l4.4-4.1c.3-.3.1-.5-.3-.3l-6.1 3.9c-.5.3-.9.4-1.5.2L5 12.6c-.7-.2-.7-.7 0-1Z" />
      </svg>
      <span>پشتیبانی تلگرام</span>
      <bdi dir="ltr" className="border-r border-white/40 pr-2 text-base font-extrabold tracking-wide">{displayPhone}</bdi>
      <ArrowUpLeft aria-hidden="true" size={16} />
    </a>
  );
}
