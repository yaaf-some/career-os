import { PageHeader } from '@/components/ui';
import { GeneratedDocsPanel } from './generated/GeneratedDocsPanel';
import { ProfileDocsPanel } from './profile-docs/ProfileDocsPanel';

/** Everything of yours that Career OS reads from disk or saves per job. */
export function FilesView() {
  return (
    <div className="mx-auto max-w-[960px] space-y-6" data-testid="files-view">
      <PageHeader
        title="Profile"
        subtitle="Edit your profile notes on disk and review tailored resumes or cover letters"
      />
      <div id="files-generated" className="scroll-mt-4">
        <GeneratedDocsPanel />
      </div>
      <div id="files-profile" className="scroll-mt-4">
        <ProfileDocsPanel />
      </div>
    </div>
  );
}
