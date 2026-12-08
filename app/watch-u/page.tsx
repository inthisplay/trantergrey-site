import type { Metadata } from 'next';
import { WatchShell } from '@/components/WatchShell';

export const metadata: Metadata = { title: 'Video', description: 'Private video viewing page.', robots: { index: false, follow: false }, icons: { icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' } };

export default function UnbrandedWatchPage() {
  return <main className="solo-video-page unbranded-watch-page"><WatchShell unbranded linkBase="/watch/u" /></main>;
}
