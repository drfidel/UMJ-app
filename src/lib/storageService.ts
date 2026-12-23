import { ref, uploadBytesResumable, getDownloadURL, deleteObject, UploadTask } from 'firebase/storage';
import { doc, setDoc, deleteDoc } from 'firebase/firestore';
import { db, storage, handleFirestoreError, OperationType } from '@/lib/firebase';

export type StorageProvider = 'firebase';

export type FileAssetCategory =
  | 'site_branding'
  | 'site_banner'
  | 'template'
  | 'manuscript'
  | 'published_pdf'
  | 'supplementary_figure'
  | 'supplementary_dataset'
  | 'ethics_approval'
  | 'avatar'
  | 'event_banner';

export type FileAccessTier = 'public' | 'open_access' | 'subscription' | 'private';

export type LinkedEntityType = 'site' | 'submission' | 'article' | 'user' | 'event' | 'library';

export interface FileAssetRecord {
  id: string;
  fileName: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  provider: StorageProvider;
  category: FileAssetCategory;
  accessTier: FileAccessTier;
  downloadUrl: string;
  storagePath: string;
  ownerUid: string;
  ownerName: string;
  linkedEntityType: LinkedEntityType;
  linkedEntityId: string;
  versionNumber?: number;
  uploadedAt: string;
}

export interface SubmissionVersionRecord {
  versionNumber: number;
  fileUrl: string;
  storagePath: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  uploadedAt: string;
  revisionNote?: string;
}

export interface SupplementaryFileRecord {
  id: string;
  label: string;
  type: 'figure' | 'dataset' | 'ethics' | 'appendix';
  fileName: string;
  fileSize: number;
  mimeType: string;
  fileUrl: string;
  storagePath: string;
  provider: StorageProvider;
  uploadedAt: string;
}

export interface UploadOptions {
  category: FileAssetCategory;
  accessTier: FileAccessTier;
  ownerUid: string;
  ownerName: string;
  linkedEntityType: LinkedEntityType;
  linkedEntityId: string;
  versionNumber?: number;
  isDemoMode?: boolean;
  skipCatalogWrite?: boolean;
}

export interface UploadCallbacks {
  onProgress?: (percent: number, stage?: string) => void;
  onCancelHandle?: (cancelFn: () => void) => void;
}

export interface UploadResult {
  asset: FileAssetRecord;
}

export const CATEGORY_LABELS: Record<FileAssetCategory, string> = {
  site_branding: 'Site Branding',
  site_banner: 'Site Banner / Cover',
  template: 'Manuscript Template',
  manuscript: 'Manuscript',
  published_pdf: 'Published PDF',
  supplementary_figure: 'Clinical Figure',
  supplementary_dataset: 'Dataset / Table',
  ethics_approval: 'Ethics / IRB Doc',
  avatar: 'Profile Avatar',
  event_banner: 'Event Banner',
};

export const ACCESS_TIER_LABELS: Record<FileAccessTier, string> = {
  open_access: 'Open Access',
  subscription: 'Subscription',
  private: 'Private (Editorial)',
  public: 'Public Asset',
};

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, '_')
    .trim();
  return (cleaned || 'file').slice(0, 120);
}

export function validateFile(
  file: File,
  options: { acceptExtensions?: string[]; acceptMimeTypes?: string[]; maxSizeMB: number }
): { valid: true } | { valid: false; error: string } {
  const maxBytes = options.maxSizeMB * 1024 * 1024;
  if (file.size <= 0) {
    return { valid: false, error: 'Selected file appears to be empty.' };
  }
  if (file.size > maxBytes) {
    return {
      valid: false,
      error: `File exceeds the ${options.maxSizeMB} MB limit (${formatFileSize(file.size)} selected).`,
    };
  }

  const ext = `.${file.name.split('.').pop()?.toLowerCase() || ''}`;
  const extAllowed =
    !options.acceptExtensions ||
    options.acceptExtensions.length === 0 ||
    options.acceptExtensions.map((e) => e.toLowerCase()).includes(ext);
  const mimeAllowed =
    !options.acceptMimeTypes ||
    options.acceptMimeTypes.length === 0 ||
    options.acceptMimeTypes.some((m) =>
      m.endsWith('/*') ? file.type.startsWith(m.replace('*', '')) : file.type === m
    );

  if (!extAllowed && !mimeAllowed) {
    const allowedText = options.acceptExtensions?.join(', ').toUpperCase() || 'supported format';
    return {
      valid: false,
      error: `Unsupported file type. Please upload ${allowedText}.`,
    };
  }

  return { valid: true };
}

export function canAccessArticleFile(
  isOpenAccess: boolean | undefined,
  userRole?: string | null
): boolean {
  if (isOpenAccess !== false) return true;
  if (!userRole) return false;
  return ['subscribed_reader', 'institutional', 'admin', 'editor', 'reviewer', 'author'].includes(
    userRole
  );
}

export function buildFirebaseStoragePath(
  category: FileAssetCategory,
  accessTier: FileAccessTier,
  ownerUid: string,
  entityId: string,
  fileName: string,
  versionNumber?: number
): string {
  const ts = Date.now();
  const safeUid = sanitizeFileName(ownerUid || 'anonymous');
  const safeEntity = sanitizeFileName(entityId || 'general');
  const safeFile = sanitizeFileName(fileName);

  switch (category) {
    case 'site_branding':
    case 'site_banner':
      return `site_assets/${safeEntity}/${ts}_${safeFile}`;
    case 'template':
      return `templates/${safeEntity}/${ts}_${safeFile}`;
    case 'manuscript':
      return `manuscripts/${safeUid}/${safeEntity}/v${versionNumber || 1}/${ts}_${safeFile}`;
    case 'supplementary_dataset':
    case 'ethics_approval':
    case 'supplementary_figure':
      return `supplementary/${safeUid}/${safeEntity}/${ts}_${safeFile}`;
    case 'published_pdf': {
      const tierFolder = accessTier === 'subscription' ? 'subscription' : 'open_access';
      return `articles/${tierFolder}/${safeEntity}/${ts}_${safeFile}`;
    }
    case 'avatar':
      return `media/avatars/${safeUid}/${ts}_${safeFile}`;
    case 'event_banner':
      return `media/events/${safeEntity}/${ts}_${safeFile}`;
    default:
      return `uploads/${safeUid}/${ts}_${safeFile}`;
  }
}

function uploadToFirebaseStorage(
  file: File | Blob,
  storagePath: string,
  contentType: string,
  callbacks?: UploadCallbacks
): Promise<{ downloadUrl: string; storagePath: string }> {
  return new Promise((resolve, reject) => {
    const fileRef = ref(storage, storagePath);
    const task: UploadTask = uploadBytesResumable(fileRef, file, {
      contentType: contentType || 'application/octet-stream',
    });

    callbacks?.onCancelHandle?.(() => {
      task.cancel();
    });

    task.on(
      'state_changed',
      (snapshot) => {
        const pct =
          snapshot.totalBytes > 0
            ? Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100)
            : 0;
        callbacks?.onProgress?.(pct, 'Uploading to Firebase Cloud Storage...');
      },
      (error) => {
        reject(error);
      },
      async () => {
        try {
          callbacks?.onProgress?.(98, 'Finalizing secure Firebase URL...');
          const downloadUrl = await getDownloadURL(task.snapshot.ref);
          resolve({ downloadUrl, storagePath });
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

export async function uploadManagedFile(
  file: File,
  options: UploadOptions,
  callbacks?: UploadCallbacks
): Promise<UploadResult> {
  const sanitized = sanitizeFileName(file.name);
  const assetId = `asset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const firebasePath = buildFirebaseStoragePath(
    options.category,
    options.accessTier,
    options.ownerUid,
    options.linkedEntityId,
    sanitized,
    options.versionNumber
  );

  if (options.isDemoMode) {
    let cancelled = false;
    callbacks?.onCancelHandle?.(() => {
      cancelled = true;
    });

    for (const step of [20, 55, 85, 100]) {
      if (cancelled) throw new Error('Upload cancelled by user.');
      callbacks?.onProgress?.(step, 'Simulating Firebase Cloud Storage upload...');
      await new Promise((r) => setTimeout(r, 120));
    }

    const demoUrl = URL.createObjectURL(file);
    const demoAsset: FileAssetRecord = {
      id: assetId,
      fileName: sanitized,
      originalName: file.name,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      provider: 'firebase',
      category: options.category,
      accessTier: options.accessTier,
      downloadUrl: demoUrl,
      storagePath: firebasePath,
      ownerUid: options.ownerUid,
      ownerName: options.ownerName || 'Demo User',
      linkedEntityType: options.linkedEntityType,
      linkedEntityId: options.linkedEntityId || assetId,
      ...(options.versionNumber ? { versionNumber: options.versionNumber } : {}),
      uploadedAt: new Date().toISOString(),
    };

    return { asset: demoAsset };
  }

  const uploadOut = await uploadToFirebaseStorage(
    file,
    firebasePath,
    file.type || 'application/octet-stream',
    callbacks
  );

  const asset: FileAssetRecord = {
    id: assetId,
    fileName: sanitized,
    originalName: file.name.slice(0, 200),
    mimeType: (file.type || 'application/octet-stream').slice(0, 120),
    sizeBytes: file.size,
    provider: 'firebase',
    category: options.category,
    accessTier: options.accessTier,
    downloadUrl: uploadOut.downloadUrl,
    storagePath: uploadOut.storagePath.slice(0, 500),
    ownerUid: options.ownerUid,
    ownerName: (options.ownerName || 'Journal User').slice(0, 120),
    linkedEntityType: options.linkedEntityType,
    linkedEntityId: (options.linkedEntityId || assetId).slice(0, 120),
    ...(options.versionNumber ? { versionNumber: options.versionNumber } : {}),
    uploadedAt: new Date().toISOString(),
  };

  if (!options.skipCatalogWrite) {
    callbacks?.onProgress?.(99, 'Indexing file metadata in Firestore...');
    try {
      await setDoc(doc(db, 'file_assets', asset.id), asset);
    } catch (err) {
      console.error('Failed to index file asset metadata:', err);
    }
  }

  callbacks?.onProgress?.(100, 'Upload complete');
  return { asset };
}

export async function deleteManagedFile(
  asset: FileAssetRecord,
  isDemoMode?: boolean
): Promise<{ storageDeleted: boolean; note?: string }> {
  if (isDemoMode) {
    return { storageDeleted: true };
  }

  let storageDeleted = false;
  let note: string | undefined;

  if (asset.storagePath) {
    try {
      const storageRef = ref(storage, asset.storagePath);
      await deleteObject(storageRef);
      storageDeleted = true;
    } catch (err: any) {
      if (err?.code === 'storage/object-not-found') {
        storageDeleted = true;
      } else {
        console.warn('Could not delete object from Firebase Storage:', err);
        note = 'Catalog record deleted; verify object removal in Firebase Storage Console.';
      }
    }
  }

  try {
    await deleteDoc(doc(db, 'file_assets', asset.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `file_assets/${asset.id}`);
  }

  return { storageDeleted, note };
}

export const DEMO_FILE_ASSETS: FileAssetRecord[] = [
  {
    id: 'asset-demo-1',
    fileName: 'malaria_surveillance_v2_revised.pdf',
    originalName: 'Malaria Surveillance Northern Uganda v2.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2_845_120,
    provider: 'firebase',
    category: 'manuscript',
    accessTier: 'private',
    downloadUrl: 'https://umaj.ug/articles/demo-malaria-v2.pdf',
    storagePath: 'manuscripts/demo-author/sub-1/v2/malaria_surveillance_v2_revised.pdf',
    ownerUid: 'demo-author',
    ownerName: 'Dr. Sarah Namukasa',
    linkedEntityType: 'submission',
    linkedEntityId: 'sub-1',
    versionNumber: 2,
    uploadedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
  },
  {
    id: 'asset-demo-2',
    fileName: 'vol46_issue2_lead_investigation.pdf',
    originalName: 'UMJ_Vol46_Issue2_Lead_Investigation.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 4_120_640,
    provider: 'firebase',
    category: 'published_pdf',
    accessTier: 'open_access',
    downloadUrl: 'https://umaj.ug/articles/vol46-2-lead.pdf',
    storagePath: 'articles/open_access/1/vol46_issue2_lead_investigation.pdf',
    ownerUid: 'demo-admin',
    ownerName: 'Editorial Production Desk',
    linkedEntityType: 'article',
    linkedEntityId: '1',
    uploadedAt: new Date(Date.now() - 86400000 * 5).toISOString(),
  },
  {
    id: 'asset-demo-3',
    fileName: 'vol46_cardiology_trial_typeset.pdf',
    originalName: 'UMJ_Vol46_Cardiology_RCT_Final.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 3_490_000,
    provider: 'firebase',
    category: 'published_pdf',
    accessTier: 'subscription',
    downloadUrl: 'https://umaj.ug/articles/vol46-2-cardiology.pdf',
    storagePath: 'articles/subscription/2/vol46_cardiology_trial_typeset.pdf',
    ownerUid: 'demo-admin',
    ownerName: 'Editorial Production Desk',
    linkedEntityType: 'article',
    linkedEntityId: '2',
    uploadedAt: new Date(Date.now() - 86400000 * 7).toISOString(),
  },
  {
    id: 'asset-demo-4',
    fileName: 'UMAJ_Manuscript_Template.docx',
    originalName: 'UMAJ_Manuscript_Template.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    sizeBytes: 128_400,
    provider: 'firebase',
    category: 'template',
    accessTier: 'public',
    downloadUrl: '/templates/UMAJ_Manuscript_Template.docx',
    storagePath: 'templates/template_word_docx/UMAJ_Manuscript_Template.docx',
    ownerUid: 'demo-admin',
    ownerName: 'Editorial Production Desk',
    linkedEntityType: 'site',
    linkedEntityId: 'template_word_docx',
    uploadedAt: new Date(Date.now() - 86400000 * 6).toISOString(),
  },
  {
    id: 'asset-demo-5',
    fileName: 'uncst_irb_clearance_2026.pdf',
    originalName: 'UNCST IRB Approval Certificate 2026.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 615_900,
    provider: 'firebase',
    category: 'ethics_approval',
    accessTier: 'private',
    downloadUrl: 'https://umaj.ug/ethics/uncst-2026.pdf',
    storagePath: 'supplementary/demo-author/sub-1/uncst_irb_clearance_2026.pdf',
    ownerUid: 'demo-author',
    ownerName: 'Dr. Sarah Namukasa',
    linkedEntityType: 'submission',
    linkedEntityId: 'sub-1',
    uploadedAt: new Date(Date.now() - 86400000 * 4).toISOString(),
  },
  {
    id: 'asset-demo-6',
    fileName: 'uma_annual_conference_2026_banner.jpg',
    originalName: 'UMA Annual Scientific Conference Banner.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 1_240_500,
    provider: 'firebase',
    category: 'event_banner',
    accessTier: 'public',
    downloadUrl: 'https://images.unsplash.com/photo-1587825140708-dfaf72ae4b04?w=1200&q=80',
    storagePath: 'media/events/1/uma_annual_conference_2026_banner.jpg',
    ownerUid: 'demo-admin',
    ownerName: 'UMA Communications',
    linkedEntityType: 'event',
    linkedEntityId: '1',
    uploadedAt: new Date(Date.now() - 86400000 * 9).toISOString(),
  },
];
