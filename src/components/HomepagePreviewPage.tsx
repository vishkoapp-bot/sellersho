import type { MouseEvent } from 'react';
import { HomepagePreviewFeed } from './HomepagePreviewFeed';
import { Header } from './Header';
import { Footer } from './Footer';
import { BottomNav } from './BottomNav';
import { HeroSlider } from './HeroSlider';
import { CategoriesBar } from './CategoriesBar';
import { SpecialDealsSlider } from './SpecialDealsSlider';

function previewClick(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('.central-campaign-controls button')) return;
  event.preventDefault();
  event.stopPropagation();
}

export function HomepagePreviewPage() {
  return <div dir="rtl" className="central-site w-full" onClickCapture={previewClick} onAuxClickCapture={previewClick} onSubmitCapture={event => event.preventDefault()}>
    <Header />
    <main id="main-content" className="central-wrap central-home">
      <HeroSlider />
      <CategoriesBar />
      <SpecialDealsSlider />
      <HomepagePreviewFeed />
    </main>
    <Footer />
    <BottomNav />
  </div>;
}
