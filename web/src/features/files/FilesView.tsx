import { PageHeader } from '@/components/ui';
import { GeneratedDocsPanel } from './generated/GeneratedDocsPanel';
import { GoogleShortcuts } from './GoogleShortcuts';
import { ProfileDocsPanel } from './profile-docs/ProfileDocsPanel';

/** Everything of yours that Career OS reads or writes. */
export function FilesView() {
  return (
    <div className="mx-auto max-w-[760px] space-y-6" data-testid="files-view">
      <PageHeader title="Your files" subtitle="What Career OS reads about you and what it writes for you" />
      <div id="files-google" className="scroll-mt-4">
        <GoogleShortcuts />
      </div>
      <div id="files-generated" className="scroll-mt-4">
        <GeneratedDocsPanel />
      </div>
      <div id="files-profile" className="scroll-mt-4">
        <ProfileDocsPanel />
      </div>
    </div>
  );
}
