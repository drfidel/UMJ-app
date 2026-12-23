import { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { collection, doc, setDoc, updateDoc, query, where, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/lib/AuthContext';
import { useSiteAssets } from '@/lib/SiteAssetsContext';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  X,
  Plus,
  Download,
  Paperclip,
  Image as ImageIcon,
  Database,
  ShieldCheck,
  History,
  HardDrive,
} from 'lucide-react';
import { toast } from 'sonner';
import FileUploadDropzone from '@/components/FileUploadDropzone';
import {
  uploadManagedFile,
  formatFileSize,
  SubmissionVersionRecord,
  SupplementaryFileRecord,
  FileAssetCategory,
} from '@/lib/storageService';

const formSchema = z.object({
  title: z.string().min(10, 'Title must be at least 10 characters.').max(500, 'Title is too long.'),
  abstract: z.string().min(100, 'Abstract must be at least 100 characters.').max(5000, 'Abstract is too long.'),
  coAuthors: z.array(z.object({ name: z.string().min(2, 'Name must be at least 2 characters') })).optional(),
  keywords: z.string().min(3, 'Please provide at least one keyword.'),
  specialty: z.string().min(1, 'Please select a medical specialty.'),
  coverLetter: z.string().optional(),
  isRevision: z.boolean().default(false).optional(),
  originalSubmissionId: z.string().optional(),
  revisionNote: z.string().max(1000, 'Revision summary is too long.').optional(),
});

export const medicalSpecialties = [
  'General Medicine',
  'Internal Medicine',
  'Surgery',
  'Pediatrics',
  'Obstetrics & Gynecology',
  'Public Health',
  'Infectious Diseases',
  'Tropical Medicine',
  'Cardiology',
  'Neurology',
  'Oncology',
  'Psychiatry',
  'Dermatology',
  'Family Medicine',
  'Other',
];

const SUPPLEMENT_TYPES: {
  value: SupplementaryFileRecord['type'];
  label: string;
  category: FileAssetCategory;
  accept: string[];
  maxSizeMB: number;
  hint: string;
}[] = [
  {
    value: 'figure',
    label: 'Clinical Figure / Chart (Firebase Storage)',
    category: 'supplementary_figure',
    accept: ['.png', '.jpg', '.jpeg', '.webp', '.svg'],
    maxSizeMB: 10,
    hint: 'High-resolution PNG, JPG, WebP, or SVG · Max 10 MB',
  },
  {
    value: 'dataset',
    label: 'Dataset / Statistical Table (Firebase Storage)',
    category: 'supplementary_dataset',
    accept: ['.csv', '.xlsx', '.xls', '.zip', '.pdf'],
    maxSizeMB: 20,
    hint: 'CSV, Excel, ZIP archive, or PDF table · Max 20 MB',
  },
  {
    value: 'ethics',
    label: 'Ethics / IRB Clearance Document (Firebase Storage)',
    category: 'ethics_approval',
    accept: ['.pdf', '.docx', '.png', '.jpg'],
    maxSizeMB: 10,
    hint: 'IRB / UNCST approval PDF or scan · Max 10 MB',
  },
  {
    value: 'appendix',
    label: 'Supplementary Appendix (Firebase Storage)',
    category: 'supplementary_dataset',
    accept: ['.pdf', '.docx', '.zip'],
    maxSizeMB: 20,
    hint: 'PDF, DOCX, or ZIP appendix · Max 20 MB',
  },
];

export default function Submit() {
  const { user, profile, signInWithGoogle, isDemoMode } = useAuth();
  const { getAssetUrl } = useSiteAssets();
  const [searchParams] = useSearchParams();
  const isRevisionParam = searchParams.get('revision') === 'true';
  const revisionIdParam = searchParams.get('id') || '';

  const [draftEntityId] = useState(() => `sub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const [file, setFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStage, setUploadStage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [submittedVersion, setSubmittedVersion] = useState<number>(1);
  const [showRolePrompt, setShowRolePrompt] = useState(false);
  const [pendingSubmitData, setPendingSubmitData] = useState<z.infer<typeof formSchema> | null>(null);
  const [revisionsNeeded, setRevisionsNeeded] = useState<any[]>([]);

  // Supplementary attachments state
  const [supplementaryFiles, setSupplementaryFiles] = useState<SupplementaryFileRecord[]>([]);
  const [suppType, setSuppType] = useState<SupplementaryFileRecord['type']>('figure');
  const [suppLabel, setSuppLabel] = useState('');

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: '',
      abstract: '',
      coAuthors: [],
      keywords: '',
      specialty: '',
      coverLetter: '',
      isRevision: isRevisionParam,
      originalSubmissionId: revisionIdParam,
      revisionNote: '',
    },
  });

  const { fields: coAuthorFields, append: appendCoAuthor, remove: removeCoAuthor } = useFieldArray({
    control: form.control,
    name: 'coAuthors',
  });

  const isRevision = form.watch('isRevision');
  const originalSubmissionId = form.watch('originalSubmissionId');

  const selectedOriginalSubmission = useMemo(
    () => revisionsNeeded.find((r) => r.id === originalSubmissionId),
    [revisionsNeeded, originalSubmissionId]
  );

  const nextVersionNumber = useMemo(() => {
    if (!isRevision || !selectedOriginalSubmission) return 1;
    const existingVersions = Array.isArray(selectedOriginalSubmission.versions)
      ? selectedOriginalSubmission.versions
      : [];
    return existingVersions.length > 0
      ? Math.max(...existingVersions.map((v: any) => v.versionNumber || 1)) + 1
      : 2;
  }, [isRevision, selectedOriginalSubmission]);

  const activeSuppConfig = useMemo(
    () => SUPPLEMENT_TYPES.find((t) => t.value === suppType) || SUPPLEMENT_TYPES[0],
    [suppType]
  );

  useEffect(() => {
    const fetchRevisions = async () => {
      if (!user) return;
      if (isDemoMode) {
        if (user.uid.includes('author') || isRevisionParam) {
          setRevisionsNeeded([
            {
              id: revisionIdParam || 'sub-2',
              title: 'Antimicrobial Stewardship Outcomes Across Regional Referral Hospitals in Uganda',
              abstract:
                'A prospective multi-center evaluation of antimicrobial stewardship protocols across four regional referral hospitals in Uganda assessing prescribing appropriateness, inpatient mortality, and resistance patterns over 18 months.',
              coAuthors: ['Dr. Grace Atim'],
              keywords: ['Antimicrobial Stewardship', 'Infectious Diseases', 'Uganda'],
              specialty: 'Infectious Diseases',
              status: 'revision_requested',
              fileUrl: 'https://umaj.ug/articles/demo-stewardship-v1.pdf',
              fileName: 'stewardship_manuscript_v1.pdf',
              fileSize: 2_145_000,
              versions: [
                {
                  versionNumber: 1,
                  fileUrl: 'https://umaj.ug/articles/demo-stewardship-v1.pdf',
                  storagePath: 'manuscripts/demo-author/sub-2/v1/stewardship_manuscript_v1.pdf',
                  fileName: 'stewardship_manuscript_v1.pdf',
                  fileSize: 2_145_000,
                  mimeType: 'application/pdf',
                  uploadedAt: new Date(Date.now() - 86400000 * 14).toISOString(),
                  revisionNote: 'Initial submission',
                },
              ],
            },
          ]);
        }
        return;
      }
      try {
        const q = query(
          collection(db, 'submissions'),
          where('authorUid', '==', user.uid),
          where('status', '==', 'revision_requested')
        );
        const snap = await getDocs(q);
        setRevisionsNeeded(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })));
      } catch (error) {
        if (error instanceof Error && error.message.includes('offline')) {
          // Silent fallback
        } else {
          console.error('Error fetching revisions:', error);
        }
      }
    };
    fetchRevisions();
  }, [user, isDemoMode, isRevisionParam, revisionIdParam]);

  // Auto-fill form when a revision is selected
  useEffect(() => {
    if (isRevision && selectedOriginalSubmission) {
      form.setValue('title', selectedOriginalSubmission.title);
      form.setValue('abstract', selectedOriginalSubmission.abstract);
      form.setValue(
        'coAuthors',
        (selectedOriginalSubmission.coAuthors || []).map((name: string) => ({ name }))
      );
      form.setValue('keywords', (selectedOriginalSubmission.keywords || []).join(', '));
      if (selectedOriginalSubmission.specialty) {
        form.setValue('specialty', selectedOriginalSubmission.specialty);
      }
      if (Array.isArray(selectedOriginalSubmission.supplementaryFiles)) {
        setSupplementaryFiles(selectedOriginalSubmission.supplementaryFiles);
      }
    }
  }, [isRevision, selectedOriginalSubmission, form]);

  // Draft saving and loading
  const [draftRestored, setDraftRestored] = useState(false);
  const watchedValues = form.watch();

  useEffect(() => {
    if (!draftRestored) {
      const savedDraft = localStorage.getItem('umaj_draft_submission');
      if (savedDraft) {
        try {
          const parsedDraft = JSON.parse(savedDraft);
          if (!isRevisionParam && !revisionIdParam) {
            form.reset(parsedDraft);
            toast.info('Restored unsaved draft');
          }
        } catch (e) {
          console.error('Failed to parse draft', e);
        }
      }
      setDraftRestored(true);
    }
  }, [draftRestored, form, isRevisionParam, revisionIdParam]);

  useEffect(() => {
    if (draftRestored) {
      const timeoutId = setTimeout(() => {
        localStorage.setItem('umaj_draft_submission', JSON.stringify(watchedValues));
      }, 1000);
      return () => clearTimeout(timeoutId);
    }
  }, [watchedValues, draftRestored]);

  const onSubmit = async (values: z.infer<typeof formSchema>) => {
    if (!user || !profile) {
      toast.error('You must be logged in to submit a manuscript.');
      return;
    }

    if (!file) {
      toast.error('Please upload your manuscript file.');
      return;
    }

    if (!['author', 'admin', 'editor'].includes(profile.role)) {
      setPendingSubmitData(values);
      setShowRolePrompt(true);
      return;
    }

    if (values.isRevision && !values.originalSubmissionId) {
      form.setError('originalSubmissionId', {
        type: 'manual',
        message: 'Please select the manuscript you are revising.',
      });
      return;
    }

    await processSubmission(values);
  };

  const handleConfirmRoleSwitch = async () => {
    if (!user || !pendingSubmitData) return;

    setIsSubmitting(true);
    try {
      const userRef = doc(db, 'users', user.uid);
      await updateDoc(userRef, { role: 'author' });

      await processSubmission(pendingSubmitData);
      setShowRolePrompt(false);
      setPendingSubmitData(null);
    } catch (error) {
      console.error('Error updating role:', error);
      toast.error('Failed to update role. Please try again.');
      setIsSubmitting(false);
    }
  };

  const processSubmission = async (values: z.infer<typeof formSchema>) => {
    if (!user || !profile || !file) return;

    setIsSubmitting(true);
    setUploadProgress(5);
    setUploadStage('Validating and preparing manuscript upload...');

    try {
      const targetSubmissionId =
        values.isRevision && values.originalSubmissionId
          ? values.originalSubmissionId
          : draftEntityId;

      const versionNum = values.isRevision ? nextVersionNumber : 1;

      // 1. Upload manuscript via unified Storage Service (Firebase Cloud Storage)
      const { asset } = await uploadManagedFile(
        file,
        {
          category: 'manuscript',
          accessTier: 'private',
          ownerUid: user.uid,
          ownerName: profile.displayName || user.email || 'Author',
          linkedEntityType: 'submission',
          linkedEntityId: targetSubmissionId,
          versionNumber: versionNum,
          isDemoMode,
        },
        {
          onProgress: (pct, stage) => {
            setUploadProgress(pct);
            if (stage) setUploadStage(stage);
          },
        }
      );

      const newVersionEntry: SubmissionVersionRecord = {
        versionNumber: versionNum,
        fileUrl: asset.downloadUrl,
        storagePath: asset.storagePath,
        fileName: asset.originalName,
        fileSize: asset.sizeBytes,
        mimeType: asset.mimeType,
        uploadedAt: asset.uploadedAt,
        revisionNote:
          values.revisionNote?.trim() ||
          (versionNum === 1 ? 'Initial manuscript submission' : `Revision v${versionNum}`),
      };

      const keywordsList = values.keywords
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean)
        .slice(0, 20);
      const coAuthorsList = values.coAuthors
        ? values.coAuthors
            .map((a) => a.name.trim())
            .filter(Boolean)
            .slice(0, 50)
        : [];

      if (isDemoMode) {
        setSubmittedVersion(versionNum);
        setIsSuccess(true);
        localStorage.removeItem('umaj_draft_submission');
        toast.success(
          values.isRevision
            ? `Demo: Revised manuscript (v${versionNum}) submitted!`
            : 'Demo: Manuscript and attachments submitted!'
        );
        return;
      }

      const nowIso = new Date().toISOString();

      if (values.isRevision && values.originalSubmissionId) {
        const priorVersions: SubmissionVersionRecord[] = Array.isArray(
          selectedOriginalSubmission?.versions
        )
          ? selectedOriginalSubmission.versions
          : selectedOriginalSubmission?.fileUrl
          ? [
              {
                versionNumber: 1,
                fileUrl: selectedOriginalSubmission.fileUrl,
                storagePath: selectedOriginalSubmission.storagePath || '',
                fileName: selectedOriginalSubmission.fileName || 'manuscript_v1.pdf',
                fileSize: selectedOriginalSubmission.fileSize || 0,
                mimeType: 'application/pdf',
                uploadedAt: selectedOriginalSubmission.submittedAt || nowIso,
                revisionNote: 'Initial submission',
              },
            ]
          : [];

        const submissionRef = doc(db, 'submissions', values.originalSubmissionId);
        await updateDoc(submissionRef, {
          title: values.title.trim(),
          abstract: values.abstract.trim(),
          coAuthors: coAuthorsList,
          keywords: keywordsList,
          specialty: values.specialty,
          coverLetter: values.coverLetter?.trim() || '',
          fileUrl: asset.downloadUrl,
          fileName: asset.originalName,
          fileSize: asset.sizeBytes,
          storagePath: asset.storagePath,
          versions: [...priorVersions, newVersionEntry],
          supplementaryFiles,
          status: 'submitted',
          updatedAt: nowIso,
        });
      } else {
        const submissionRef = doc(db, 'submissions', targetSubmissionId);
        const submissionData = {
          id: targetSubmissionId,
          authorUid: user.uid,
          title: values.title.trim(),
          abstract: values.abstract.trim(),
          coAuthors: coAuthorsList,
          keywords: keywordsList,
          specialty: values.specialty,
          coverLetter: values.coverLetter?.trim() || '',
          fileUrl: asset.downloadUrl,
          fileName: asset.originalName,
          fileSize: asset.sizeBytes,
          storagePath: asset.storagePath,
          versions: [newVersionEntry],
          supplementaryFiles,
          status: 'submitted',
          submittedAt: nowIso,
          updatedAt: nowIso,
        };

        await setDoc(submissionRef, submissionData);
      }

      setSubmittedVersion(versionNum);
      setIsSuccess(true);
      localStorage.removeItem('umaj_draft_submission');
      toast.success(
        values.isRevision
          ? `Revised manuscript (v${versionNum}) submitted successfully!`
          : 'Manuscript submitted successfully!'
      );
    } catch (error: any) {
      console.error('Submission error:', error);
      toast.error(error?.message || 'Failed to submit manuscript. Please try again.');
    } finally {
      setIsSubmitting(false);
      setUploadProgress(0);
      setUploadStage('');
    }
  };

  if (!user) {
    return (
      <div className="bg-background min-h-screen py-20 px-4">
        <div className="max-w-2xl mx-auto">
          <Card className="text-center py-12 border-border bg-card">
            <CardHeader>
              <div className="mx-auto w-14 h-14 bg-primary/10 text-primary rounded-full flex items-center justify-center mb-4">
                <AlertCircle className="h-7 w-7" />
              </div>
              <CardTitle className="font-editorial text-2xl text-foreground">Authentication Required</CardTitle>
              <CardDescription className="text-base mt-2 text-muted-foreground">
                You must be signed in to submit a manuscript to the Uganda Medical Journal.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button onClick={signInWithGoogle} size="lg" className="mt-4">
                Sign In with Google
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  if (isSuccess) {
    return (
      <div className="bg-background min-h-screen py-20 px-4">
        <div className="max-w-2xl mx-auto">
          <Card className="text-center py-12 border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30">
            <CardHeader>
              <div className="mx-auto w-14 h-14 bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 rounded-full flex items-center justify-center mb-4">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <CardTitle className="font-editorial text-2xl text-emerald-900 dark:text-emerald-200">
                {submittedVersion > 1 ? `Revision v${submittedVersion} Received` : 'Submission Received'}
              </CardTitle>
              <CardDescription className="text-base mt-2 text-emerald-800 dark:text-emerald-300/90">
                Your manuscript (v{submittedVersion})
                {supplementaryFiles.length > 0
                  ? ` and ${supplementaryFiles.length} supplementary file${supplementaryFiles.length === 1 ? '' : 's'}`
                  : ''}{' '}
                have been securely stored and logged into our editorial workflow.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex justify-center gap-4 mt-6">
              <Link to="/dashboard" className={buttonVariants({ variant: 'outline' })}>
                Go to Dashboard
              </Link>
              <Button
                onClick={() => {
                  form.reset();
                  setFile(null);
                  setSupplementaryFiles([]);
                  setIsSuccess(false);
                }}
              >
                Submit Another
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-background min-h-screen py-12">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-8 border-b border-border pb-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
            Editorial Submission Portal
          </p>
          <h1 className="font-editorial text-3xl sm:text-4xl font-bold text-foreground mb-2">
            Submit Manuscript
          </h1>
          <p className="text-muted-foreground">
            Submit your original research, clinical trial, or case report for double-blind peer review. Read our{' '}
            <Link to="/author-guidelines" className="text-primary hover:underline font-medium">
              Author Guidelines
            </Link>{' '}
            prior to submission.
          </p>
        </div>

        <Card className="border-border shadow-sm mb-8 bg-muted/40">
          <CardHeader className="border-b border-border pb-4">
            <CardTitle className="font-editorial text-xl text-foreground flex items-center">
              <FileText className="mr-2 h-5 w-5 text-primary" />
              Submission Guidelines &amp; Templates
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-6 grid grid-cols-1 md:grid-cols-2 gap-6 text-sm text-foreground/85">
            <div>
              <h3 className="font-bold text-foreground mb-2 flex items-center">
                <span className="w-6 h-6 rounded-full border border-border bg-card text-primary flex items-center justify-center mr-2 text-xs font-mono">
                  1
                </span>
                Formatting &amp; File Storage
              </h3>
              <ul className="list-disc pl-5 space-y-1 text-muted-foreground ml-2 mb-4">
                <li>Submit manuscripts in DOCX or PDF format (Max 10 MB, version-tracked).</li>
                <li>Attach clinical figures, datasets, and IRB/ethics documents securely via Firebase Storage.</li>
                <li>Structured abstract required (100–500 words): Background, Methods, Results, Conclusion.</li>
                <li>Include 3–5 keywords to aid medical indexing.</li>
              </ul>

              <div className="p-4 rounded-lg border border-border bg-card">
                <h4 className="font-semibold text-foreground mb-1.5 flex items-center text-sm">
                  <Download className="mr-2 h-4 w-4 text-primary" />
                  Manuscript Templates
                </h4>
                <p className="text-xs text-muted-foreground mb-3">
                  Download our pre-formatted templates to meet UMJ formatting requirements.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <a
                    href={getAssetUrl('template_word_docx')}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="UMAJ_Manuscript_Template.docx"
                    className="flex-1"
                  >
                    <Button type="button" variant="outline" size="sm" className="w-full justify-start text-xs h-8">
                      <FileText className="mr-2 h-3.5 w-3.5 text-primary" /> Word (.docx)
                    </Button>
                  </a>
                  <a
                    href={getAssetUrl('template_latex_zip')}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="UMAJ_LaTeX_Template.zip"
                    className="flex-1"
                  >
                    <Button type="button" variant="outline" size="sm" className="w-full justify-start text-xs h-8">
                      <FileText className="mr-2 h-3.5 w-3.5 text-primary" /> LaTeX (.zip)
                    </Button>
                  </a>
                </div>
              </div>
            </div>

            <div>
              <h3 className="font-bold text-foreground mb-2 flex items-center">
                <span className="w-6 h-6 rounded-full border border-border bg-card text-primary flex items-center justify-center mr-2 text-xs font-mono">
                  2
                </span>
                Peer Review &amp; Revision Tracking
              </h3>
              <ul className="list-disc pl-5 space-y-1 text-muted-foreground ml-2">
                <li>All submissions undergo strict double-blind peer review.</li>
                <li>Initial editorial screening takes 3–5 working days.</li>
                <li>Every revised upload is preserved in a versioned timeline (v1, v2, v3).</li>
                <li>Your form progress auto-saves locally as you type.</li>
              </ul>
            </div>

            <div className="md:col-span-2 border-t border-border pt-4">
              <h3 className="font-bold text-foreground mb-2 flex items-center">
                <span className="w-6 h-6 rounded-full border border-border bg-card text-primary flex items-center justify-center mr-2 text-xs font-mono">
                  3
                </span>
                Ethical Considerations
              </h3>
              <ul className="list-disc pl-5 space-y-1 text-muted-foreground ml-2">
                <li>Research involving human or animal subjects must include IRB approval statements and informed consent declarations.</li>
                <li>Authors must declare any potential financial or non-financial conflicts of interest.</li>
                <li>UMJ enforces a strict policy against plagiarism, duplicate submission, and data falsification.</li>
              </ul>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-sm">
          <CardHeader className="border-b border-border pb-6">
            <CardTitle className="font-editorial text-2xl text-foreground">Manuscript Details</CardTitle>
            <CardDescription>All fields marked with an asterisk (*) are required.</CardDescription>
          </CardHeader>
          <CardContent className="pt-6">
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">
              {revisionsNeeded.length > 0 && (
                <div className="bg-primary/5 p-4 rounded-lg border border-primary/20 mb-6">
                  <div className="flex items-center space-x-2 mb-3">
                    <input
                      type="checkbox"
                      id="isRevision"
                      className="h-4 w-4 rounded border-border text-primary focus:ring-ring"
                      {...form.register('isRevision')}
                    />
                    <Label htmlFor="isRevision" className="text-foreground font-semibold cursor-pointer">
                      This is a revised manuscript
                    </Label>
                  </div>

                  {isRevision && (
                    <div className="space-y-4 pl-5 mt-3 border-l-2 border-primary py-1">
                      <div>
                        <Label htmlFor="originalSubmissionId" className="text-foreground font-semibold text-base">
                          Select Manuscript to Revise *
                        </Label>
                        <p className="text-xs text-muted-foreground mt-1 mb-2.5">
                          Select the original submission below to preserve its version history (new upload will be logged as{' '}
                          <span className="font-mono font-semibold text-primary">v{nextVersionNumber}</span>).
                        </p>
                        <Select
                          value={originalSubmissionId || ''}
                          onValueChange={(val) => form.setValue('originalSubmissionId', val || '')}
                        >
                          <SelectTrigger className="bg-background border-border">
                            <SelectValue placeholder="Locate and select the original submission..." />
                          </SelectTrigger>
                          <SelectContent>
                            {revisionsNeeded.map((rev) => (
                              <SelectItem key={rev.id} value={rev.id}>
                                {rev.title.substring(0, 58)}
                                {rev.title.length > 58 ? '...' : ''}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {form.formState.errors.originalSubmissionId && (
                          <p className="text-sm text-red-500 font-medium mt-1">
                            {form.formState.errors.originalSubmissionId.message}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="revisionNote" className="text-foreground font-semibold text-sm flex items-center gap-1.5">
                          <History className="h-3.5 w-3.5 text-primary" />
                          Summary of Revisions (Version v{nextVersionNumber} Note)
                        </Label>
                        <Textarea
                          id="revisionNote"
                          placeholder="Briefly summarize the changes addressing reviewer and editor comments..."
                          className="min-h-[80px] bg-background"
                          {...form.register('revisionNote')}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="title" className="text-foreground font-semibold">
                  Manuscript Title *
                </Label>
                <Input
                  id="title"
                  placeholder="Enter the full title of your manuscript"
                  className="bg-background"
                  {...form.register('title')}
                />
                {form.formState.errors.title && (
                  <p className="text-sm text-red-500">{form.formState.errors.title.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="abstract" className="text-foreground font-semibold">
                  Abstract *
                </Label>
                <Textarea
                  id="abstract"
                  placeholder="Paste your abstract here (100-500 words recommended)"
                  className="min-h-[200px] bg-background"
                  {...form.register('abstract')}
                />
                <p className="text-sm text-muted-foreground">
                  Include Background, Methods, Results, and Conclusion.
                </p>
                {form.formState.errors.abstract && (
                  <p className="text-sm text-red-500">{form.formState.errors.abstract.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="specialty" className="text-foreground font-semibold">
                  Medical Specialty *
                </Label>
                <Select
                  value={form.watch('specialty') || ''}
                  onValueChange={(val) => form.setValue('specialty', val || '')}
                >
                  <SelectTrigger className="bg-background w-full sm:w-72">
                    <SelectValue placeholder="Select a specialty" />
                  </SelectTrigger>
                  <SelectContent>
                    {medicalSpecialties.map((specialty) => (
                      <SelectItem key={specialty} value={specialty}>
                        {specialty}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {form.formState.errors.specialty && (
                  <p className="text-sm text-red-500">{form.formState.errors.specialty.message}</p>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-4">
                  <div>
                    <Label className="text-foreground font-semibold mb-2 block">Co-Authors</Label>
                    <p className="text-sm text-muted-foreground mb-2">
                      You are automatically included as the primary author.
                    </p>
                  </div>
                  <div className="space-y-3">
                    {coAuthorFields.map((field, index) => (
                      <div key={field.id} className="flex items-center gap-2">
                        <Input
                          placeholder="e.g., Dr. Peter Okello"
                          className="bg-background flex-grow"
                          {...form.register(`coAuthors.${index}.name` as const)}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => removeCoAuthor(index)}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                    {form.formState.errors.coAuthors && (
                      <p className="text-sm text-red-500">Please enter valid names for all co-authors.</p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => appendCoAuthor({ name: '' })}
                    className="mt-2"
                  >
                    <Plus className="h-4 w-4 mr-2" /> Add Co-Author
                  </Button>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="keywords" className="text-foreground font-semibold">
                    Keywords *
                  </Label>
                  <Input
                    id="keywords"
                    placeholder="e.g., Malaria, Public Health, Uganda"
                    className="bg-background"
                    {...form.register('keywords')}
                  />
                  <p className="text-sm text-muted-foreground">Comma-separated list of 3–5 keywords.</p>
                  {form.formState.errors.keywords && (
                    <p className="text-sm text-red-500">{form.formState.errors.keywords.message}</p>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="coverLetter" className="text-foreground font-semibold">
                  Cover Letter (Optional)
                </Label>
                <Textarea
                  id="coverLetter"
                  placeholder="Paste or write your cover letter here..."
                  className="min-h-[140px] bg-background"
                  {...form.register('coverLetter')}
                />
                <p className="text-sm text-muted-foreground">
                  Address your letter to the Editor-in-Chief. Briefly explain the significance of your research and confirm it is original and not under consideration elsewhere.
                </p>
              </div>

              {/* Primary Manuscript File Uploader */}
              <div className="space-y-3 pt-2 border-t border-border">
                <FileUploadDropzone
                  label={
                    isRevision
                      ? `Revised Manuscript File (v${nextVersionNumber}) *`
                      : 'Primary Manuscript File (v1) *'
                  }
                  helperText="PDF or Word (.docx) · Max 10 MB · Stored privately in Firebase Cloud Storage"
                  acceptExtensions={['.pdf', '.docx', '.doc']}
                  acceptMimeTypes={[
                    'application/pdf',
                    'application/msword',
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                  ]}
                  maxSizeMB={10}
                  selectedFile={file}
                  onFileSelected={setFile}
                  uploadOptions={{
                    category: 'manuscript',
                    accessTier: 'private',
                    ownerUid: user.uid,
                    ownerName: profile?.displayName || user.email || 'Author',
                    linkedEntityType: 'submission',
                    linkedEntityId: originalSubmissionId || draftEntityId,
                    versionNumber: isRevision ? nextVersionNumber : 1,
                    isDemoMode,
                  }}
                />
              </div>

              {/* Supplementary Files, Clinical Figures & Ethics Docs */}
              <div className="space-y-4 pt-4 border-t border-border">
                <div>
                  <h3 className="text-base font-semibold text-foreground flex items-center gap-2">
                    <Paperclip className="h-4 w-4 text-primary" />
                    Supplementary Figures, Datasets &amp; Ethics Forms (Optional)
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Clinical figures, datasets, and IRB clearance letters are securely stored in Firebase Cloud Storage.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="supp-type" className="text-xs font-semibold">
                      Attachment Category
                    </Label>
                    <Select
                      value={suppType}
                      onValueChange={(val) =>
                        setSuppType((val || 'figure') as SupplementaryFileRecord['type'])
                      }
                    >
                      <SelectTrigger id="supp-type" className="bg-background">
                        <SelectValue placeholder="Select attachment type" />
                      </SelectTrigger>
                      <SelectContent>
                        {SUPPLEMENT_TYPES.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="supp-label" className="text-xs font-semibold">
                      Attachment Label (Optional)
                    </Label>
                    <Input
                      id="supp-label"
                      value={suppLabel}
                      onChange={(e) => setSuppLabel(e.target.value)}
                      placeholder="e.g., Figure 1: Survival Curve or UNCST IRB Approval"
                      className="bg-background"
                    />
                  </div>
                </div>

                <FileUploadDropzone
                  compact
                  label={`Attach ${activeSuppConfig.label.split(' (')[0]}`}
                  helperText={activeSuppConfig.hint}
                  acceptExtensions={activeSuppConfig.accept}
                  maxSizeMB={activeSuppConfig.maxSizeMB}
                  autoUpload
                  uploadOptions={{
                    category: activeSuppConfig.category,
                    accessTier: suppType === 'ethics' ? 'private' : 'private',
                    ownerUid: user.uid,
                    ownerName: profile?.displayName || user.email || 'Author',
                    linkedEntityType: 'submission',
                    linkedEntityId: originalSubmissionId || draftEntityId,
                    isDemoMode,
                  }}
                  onUploaded={(asset) => {
                    const entry: SupplementaryFileRecord = {
                      id: asset.id,
                      label: suppLabel.trim() || asset.originalName,
                      type: suppType,
                      fileName: asset.originalName,
                      fileSize: asset.sizeBytes,
                      mimeType: asset.mimeType,
                      fileUrl: asset.downloadUrl,
                      storagePath: asset.storagePath,
                      provider: asset.provider,
                      uploadedAt: asset.uploadedAt,
                    };
                    setSupplementaryFiles((prev) => [...prev, entry]);
                    setSuppLabel('');
                  }}
                />

                {supplementaryFiles.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Attached Supplementary Files ({supplementaryFiles.length})
                    </p>
                    <div className="divide-y divide-border rounded-lg border border-border bg-muted/20">
                      {supplementaryFiles.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {item.type === 'figure' ? (
                              <ImageIcon className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                            ) : item.type === 'ethics' ? (
                              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            ) : (
                              <Database className="h-4 w-4 text-primary shrink-0" />
                            )}
                            <div className="min-w-0">
                              <p className="font-medium text-foreground truncate">{item.label}</p>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                <span className="truncate max-w-[200px]">{item.fileName}</span>
                                <span>·</span>
                                <span className="font-mono">{formatFileSize(item.fileSize)}</span>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1">
                                  <HardDrive className="h-3 w-3 text-primary" />
                                  Firebase Storage
                                </span>
                              </div>
                            </div>
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive shrink-0"
                            onClick={() =>
                              setSupplementaryFiles((prev) => prev.filter((f) => f.id !== item.id))
                            }
                            aria-label={`Remove ${item.label}`}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {isSubmitting && uploadProgress > 0 && (
                <div className="rounded-lg border border-primary/25 bg-primary/5 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span className="text-foreground">{uploadStage || 'Uploading manuscript...'}</span>
                    <span className="font-mono font-semibold text-primary tabular-nums">
                      {uploadProgress}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-primary transition-all duration-200 rounded-full"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="pt-6 border-t border-border flex justify-end">
                <Button
                  type="submit"
                  size="lg"
                  className="min-w-[190px]"
                  disabled={isSubmitting}
                >
                  {isSubmitting
                    ? `Uploading (${uploadProgress}%)...`
                    : isRevision
                    ? `Submit Revision (v${nextVersionNumber})`
                    : 'Submit Manuscript'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Dialog open={showRolePrompt} onOpenChange={setShowRolePrompt}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update Role to Author</DialogTitle>
            <DialogDescription>
              You currently do not have the &apos;Author&apos; role. To submit a manuscript, your profile needs to be updated to an Author. Do you want to proceed?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-6">
            <Button variant="outline" onClick={() => setShowRolePrompt(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button onClick={handleConfirmRoleSwitch} disabled={isSubmitting}>
              {isSubmitting ? 'Processing...' : 'Confirm & Submit'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
