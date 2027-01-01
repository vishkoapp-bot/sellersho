import { Gamepad2, Headphones, Keyboard, Monitor, Mouse, Smartphone, Speaker, LayoutGrid, Laptop, Cpu } from 'lucide-react';
import { ShowcaseTemplate } from './ShowcaseTemplate';
import type { StorefrontTemplateProps } from './templateTypes';

function categoryIcon(title: string) {
  if (/هدست|هدفون|هندزفری/.test(title)) return Headphones;
  if (/کیبورد|صفحه کلید/.test(title)) return Keyboard;
  if (/موس|ماوس/.test(title)) return Mouse;
  if (/مانیتور|نمایشگر/.test(title)) return Monitor;
  if (/اسپیکر|بلندگو/.test(title)) return Speaker;
  if (/کنسول|بازی|گیم/.test(title)) return Gamepad2;
  if (/موبایل|گوشی/.test(title)) return Smartphone;
  if (/لپ/.test(title)) return Laptop;
  if (/قطعات|سخت افزار/.test(title)) return Cpu;
  return LayoutGrid;
}

export const TechTemplate = (props: StorefrontTemplateProps) =>
  <ShowcaseTemplate {...props} templateId="tpl-tech-1" iconFor={categoryIcon} />;

export default TechTemplate;
