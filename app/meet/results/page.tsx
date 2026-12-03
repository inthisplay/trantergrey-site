import type { Metadata } from 'next';
import { MeetingResults } from '@/components/MeetingResults';

export const metadata: Metadata = {
  title: 'Meeting notes — TranterGrey',
  description: 'Private TG meeting summaries and transcripts.',
  robots: { index: false, follow: false },
};
export default function MeetingResultsPage() { return <MeetingResults />; }
