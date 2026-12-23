import React, { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import { collection, deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { deleteObject, ref } from 'firebase/storage';
import { db, storage, handleFirestoreError, OperationType } from '@/lib/firebase';
import { useAuth } from '@/lib/AuthContext';
import { FileAssetRecord, uploadManagedFile } from '@/lib/storageService';
import heroCoverImg from '@/assets/images/hero_journal_cover_1794934077113.jpg';
import researchBannerImg from '@/assets/images/hero_research_banner_1794934079008.jpg';
import ogShareImg from '@/assets/images/og_journal_share_1794934078504.jpg';

export type SiteAssetSlotKey =
  | 'journal_logo'
  | 'hero_cover'
  | 'research_banner'
  | 'og_share_image'
  | 'archive_featured_cover'
  | 'template_word_docx'
  | 'template_latex_zip';

export type SiteAssetCategory = 'site_branding' | 'site_banner' | 'template';

export interface SiteAssetSlotDefinition {
  slotKey: SiteAssetSlotKey;
  label: string;
  description: string;
  usageLocation: string;
  category: SiteAssetCategory;
  acceptExtensions: string[];
  acceptMimeTypes: string[];
  maxSizeMB: number;
  defaultUrl: string;
  defaultFileName: string;
  defaultMimeType: string;
  isImage: boolean;
  optional?: boolean;
}

export interface SiteAssetRecord {
  slotKey: SiteAssetSlotKey;
  label: string;
  category: SiteAssetCategory;
  downloadUrl: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  updatedAt: string;
  updatedByUid: string;
  updatedByName?: string;
}

export interface SiteAssetActor {
  uid: string;
  name: string;
}

export interface SyncBundledProgress {
  completed: number;
  total: number;
  currentSlotKey: SiteAssetSlotKey;
  currentLabel: string;
  percent: number;
}

export interface SyncBundledResult {
  syncedCount: number;
  skippedCount: number;
  failedSlots: Array<{ slotKey: SiteAssetSlotKey; label: string; error: string }>;
}

export const SITE_ASSET_SLOTS: SiteAssetSlotDefinition[] = [
  {
    slotKey: 'journal_logo',
    label: 'Journal Masthead Logo',
    description: 'Optional emblem or crest displayed alongside the Uganda Medical Journal masthead wordmark.',
    usageLocation: 'Header Masthead (all pages)',
    category: 'site_branding',
    acceptExtensions: ['.png', '.svg', '.webp', '.jpg', '.jpeg'],
    acceptMimeTypes: ['image/png', 'image/svg+xml', 'image/webp', 'image/jpeg'],
    maxSizeMB: 5,
    defaultUrl: '',
    defaultFileName: 'umj_masthead_logo.png',
    defaultMimeType: 'image/png',
    isImage: true,
    optional: true,
  },
  {
    slotKey: 'hero_cover',
    label: 'Homepage Hero Cover',
    description: 'Primary current-issue journal cover artwork featured in the homepage masthead showcase.',
    usageLocation: 'Home Page Hero',
    category: 'site_banner',
    acceptExtensions: ['.jpg', '.jpeg', '.png', '.webp'],
    acceptMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    maxSizeMB: 10,
    defaultUrl: heroCoverImg,
    defaultFileName: 'umj_hero_journal_cover.jpg',
    defaultMimeType: 'image/jpeg',
    isImage: true,
  },
  {
    slotKey: 'research_banner',
    label: 'Research Highlight Banner',
    description: 'Editorial research & clinical excellence banner displayed in the homepage feature section.',
    usageLocation: 'Home Page Research Banner',
    category: 'site_banner',
    acceptExtensions: ['.jpg', '.jpeg', '.png', '.webp'],
    acceptMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    maxSizeMB: 10,
    defaultUrl: researchBannerImg,
    defaultFileName: 'umj_research_banner.jpg',
    defaultMimeType: 'image/jpeg',
    isImage: true,
  },
  {
    slotKey: 'archive_featured_cover',
    label: 'Archive Featured Issue Cover',
    description: 'Featured volume cover card showcased at the top of the journal Archive page.',
    usageLocation: 'Archive Page',
    category: 'site_banner',
    acceptExtensions: ['.jpg', '.jpeg', '.png', '.webp'],
    acceptMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    maxSizeMB: 10,
    defaultUrl: heroCoverImg,
    defaultFileName: 'umj_archive_featured_cover.jpg',
    defaultMimeType: 'image/jpeg',
    isImage: true,
  },
  {
    slotKey: 'og_share_image',
    label: 'Social Share Image (OG)',
    description: 'Default OpenGraph & Twitter preview image shown when journal links are shared externally.',
    usageLocation: 'SEO & Social Link Previews',
    category: 'site_branding',
    acceptExtensions: ['.jpg', '.jpeg', '.png', '.webp'],
    acceptMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    maxSizeMB: 10,
    defaultUrl: ogShareImg,
    defaultFileName: 'umj_social_share_og.jpg',
    defaultMimeType: 'image/jpeg',
    isImage: true,
  },
  {
    slotKey: 'template_word_docx',
    label: 'Word Manuscript Template',
    description: 'Official Microsoft Word (.docx) manuscript formatting template for authors.',
    usageLocation: 'Submit Page & Author Guidelines',
    category: 'template',
    acceptExtensions: ['.docx', '.doc'],
    acceptMimeTypes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
    ],
    maxSizeMB: 20,
    defaultUrl: '/templates/UMAJ_Manuscript_Template.docx',
    defaultFileName: 'UMAJ_Manuscript_Template.docx',
    defaultMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    isImage: false,
  },
  {
    slotKey: 'template_latex_zip',
    label: 'LaTeX Manuscript Template',
    description: 'Official LaTeX (.zip) source package and bibliography styles for authors.',
    usageLocation: 'Submit Page & Author Guidelines',
    category: 'template',
    acceptExtensions: ['.zip'],
    acceptMimeTypes: ['application/zip', 'application/x-zip-compressed'],
    maxSizeMB: 20,
    defaultUrl: '/templates/UMAJ_LaTeX_Template.zip',
    defaultFileName: 'UMAJ_LaTeX_Template.zip',
    defaultMimeType: 'application/zip',
    isImage: false,
  },
];

export const SITE_ASSET_SLOT_MAP: Record<SiteAssetSlotKey, SiteAssetSlotDefinition> =
  SITE_ASSET_SLOTS.reduce((acc, slot) => {
    acc[slot.slotKey] = slot;
    return acc;
  }, {} as Record<SiteAssetSlotKey, SiteAssetSlotDefinition>);

interface SiteAssetsContextValue {
  siteAssets: Partial<Record<SiteAssetSlotKey, SiteAssetRecord>>;
  loading: boolean;
  getAssetUrl: (slotKey: SiteAssetSlotKey) => string;
  getAssetRecord: (slotKey: SiteAssetSlotKey) => SiteAssetRecord | null;
  isHostedInFirebase: (slotKey: SiteAssetSlotKey) => boolean;
  saveSiteAssetFromUpload: (
    slotKey: SiteAssetSlotKey,
    asset: FileAssetRecord,
    actor: SiteAssetActor
  ) => Promise<SiteAssetRecord>;
  uploadSiteAsset: (
    slotKey: SiteAssetSlotKey,
    file: File,
    actor: SiteAssetActor,
    onProgress?: (percent: number, stage?: string) => void
  ) => Promise<SiteAssetRecord>;
  resetSiteAsset: (slotKey: SiteAssetSlotKey) => Promise<void>;
  syncAllBundledAssets: (
    actor: SiteAssetActor,
    onProgress?: (progress: SyncBundledProgress) => void
  ) => Promise<SyncBundledResult>;
}

const SiteAssetsContext = createContext<SiteAssetsContextValue | null>(null);

export const SiteAssetsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isDemoMode } = useAuth();
  const [siteAssets, setSiteAssets] = useState<Partial<Record<SiteAssetSlotKey, SiteAssetRecord>>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (isDemoMode) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsub = onSnapshot(
      collection(db, 'site_assets'),
      (snap) => {
        const next: Partial<Record<SiteAssetSlotKey, SiteAssetRecord>> = {};
        snap.docs.forEach((docSnap) => {
          const data = docSnap.data() as SiteAssetRecord;
          if (data && data.slotKey && data.slotKey in SITE_ASSET_SLOT_MAP) {
            next[data.slotKey] = data;
          }
        });
        setSiteAssets(next);
        setLoading(false);
      },
      (err) => {
        console.warn('Could not subscribe to site_assets; falling back to bundled defaults:', err);
        setLoading(false);
      }
    );

    return () => unsub();
  }, [isDemoMode]);

  const getAssetUrl = useCallback(
    (slotKey: SiteAssetSlotKey): string => {
      const liveRecord = siteAssets[slotKey];
      if (liveRecord?.downloadUrl) {
        return liveRecord.downloadUrl;
      }
      return SITE_ASSET_SLOT_MAP[slotKey]?.defaultUrl || '';
    },
    [siteAssets]
  );

  const getAssetRecord = useCallback(
    (slotKey: SiteAssetSlotKey): SiteAssetRecord | null => {
      return siteAssets[slotKey] || null;
    },
    [siteAssets]
  );

  const isHostedInFirebase = useCallback(
    (slotKey: SiteAssetSlotKey): boolean => {
      return Boolean(siteAssets[slotKey]?.downloadUrl);
    },
    [siteAssets]
  );

  const saveSiteAssetFromUpload = useCallback(
    async (
      slotKey: SiteAssetSlotKey,
      asset: FileAssetRecord,
      actor: SiteAssetActor
    ): Promise<SiteAssetRecord> => {
      const slotDef = SITE_ASSET_SLOT_MAP[slotKey];
      const record: SiteAssetRecord = {
        slotKey,
        label: slotDef.label,
        category: slotDef.category,
        downloadUrl: asset.downloadUrl,
        storagePath: asset.storagePath,
        fileName: asset.fileName,
        mimeType: asset.mimeType || slotDef.defaultMimeType,
        sizeBytes: asset.sizeBytes,
        updatedAt: new Date().toISOString(),
        updatedByUid: actor.uid,
        updatedByName: (actor.name || 'Editorial Desk').slice(0, 120),
      };

      if (isDemoMode) {
        setSiteAssets((prev) => ({ ...prev, [slotKey]: record }));
        return record;
      }

      try {
        await setDoc(doc(db, 'site_assets', slotKey), record);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `site_assets/${slotKey}`);
      }

      setSiteAssets((prev) => ({ ...prev, [slotKey]: record }));
      return record;
    },
    [isDemoMode]
  );

  const uploadSiteAsset = useCallback(
    async (
      slotKey: SiteAssetSlotKey,
      file: File,
      actor: SiteAssetActor,
      onProgress?: (percent: number, stage?: string) => void
    ): Promise<SiteAssetRecord> => {
      const slotDef = SITE_ASSET_SLOT_MAP[slotKey];
      const { asset } = await uploadManagedFile(
        file,
        {
          category: slotDef.category,
          accessTier: 'public',
          ownerUid: actor.uid,
          ownerName: actor.name || 'Editorial Desk',
          linkedEntityType: 'site',
          linkedEntityId: slotKey,
          isDemoMode,
        },
        { onProgress }
      );

      return saveSiteAssetFromUpload(slotKey, asset, actor);
    },
    [isDemoMode, saveSiteAssetFromUpload]
  );

  const resetSiteAsset = useCallback(
    async (slotKey: SiteAssetSlotKey): Promise<void> => {
      const existing = siteAssets[slotKey];

      if (isDemoMode) {
        setSiteAssets((prev) => {
          const copy = { ...prev };
          delete copy[slotKey];
          return copy;
        });
        return;
      }

      if (existing?.storagePath) {
        try {
          await deleteObject(ref(storage, existing.storagePath));
        } catch (err: any) {
          if (err?.code !== 'storage/object-not-found') {
            console.warn(`Could not delete storage object for ${slotKey}:`, err);
          }
        }
      }

      try {
        await deleteDoc(doc(db, 'site_assets', slotKey));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `site_assets/${slotKey}`);
      }

      setSiteAssets((prev) => {
        const copy = { ...prev };
        delete copy[slotKey];
        return copy;
      });
    },
    [isDemoMode, siteAssets]
  );

  const syncAllBundledAssets = useCallback(
    async (
      actor: SiteAssetActor,
      onProgress?: (progress: SyncBundledProgress) => void
    ): Promise<SyncBundledResult> => {
      const syncableSlots = SITE_ASSET_SLOTS.filter((slot) => Boolean(slot.defaultUrl));
      const pendingSlots = syncableSlots.filter((slot) => !siteAssets[slot.slotKey]?.downloadUrl);

      const skippedCount = syncableSlots.length - pendingSlots.length;
      if (pendingSlots.length === 0) {
        return { syncedCount: 0, skippedCount, failedSlots: [] };
      }

      let syncedCount = 0;
      const failedSlots: Array<{ slotKey: SiteAssetSlotKey; label: string; error: string }> = [];

      for (let i = 0; i < pendingSlots.length; i++) {
        const slot = pendingSlots[i];
        onProgress?.({
          completed: i,
          total: pendingSlots.length,
          currentSlotKey: slot.slotKey,
          currentLabel: slot.label,
          percent: Math.round((i / pendingSlots.length) * 100),
        });

        try {
          const response = await fetch(slot.defaultUrl);
          if (!response.ok) {
            throw new Error(`Could not fetch bundled file (${response.status})`);
          }
          const blob = await response.blob();
          const file = new File([blob], slot.defaultFileName, {
            type: slot.defaultMimeType || blob.type || 'application/octet-stream',
          });

          await uploadSiteAsset(slot.slotKey, file, actor, (filePct) => {
            const overallPct = Math.round(((i + filePct / 100) / pendingSlots.length) * 100);
            onProgress?.({
              completed: i,
              total: pendingSlots.length,
              currentSlotKey: slot.slotKey,
              currentLabel: slot.label,
              percent: overallPct,
            });
          });
          syncedCount++;
        } catch (err: any) {
          console.error(`Failed to sync ${slot.slotKey}:`, err);
          failedSlots.push({
            slotKey: slot.slotKey,
            label: slot.label,
            error: err?.message || 'Upload failed',
          });
        }
      }

      onProgress?.({
        completed: pendingSlots.length,
        total: pendingSlots.length,
        currentSlotKey: pendingSlots[pendingSlots.length - 1].slotKey,
        currentLabel: 'Sync complete',
        percent: 100,
      });

      return { syncedCount, skippedCount, failedSlots };
    },
    [siteAssets, uploadSiteAsset]
  );

  const value = useMemo<SiteAssetsContextValue>(
    () => ({
      siteAssets,
      loading,
      getAssetUrl,
      getAssetRecord,
      isHostedInFirebase,
      saveSiteAssetFromUpload,
      uploadSiteAsset,
      resetSiteAsset,
      syncAllBundledAssets,
    }),
    [
      siteAssets,
      loading,
      getAssetUrl,
      getAssetRecord,
      isHostedInFirebase,
      saveSiteAssetFromUpload,
      uploadSiteAsset,
      resetSiteAsset,
      syncAllBundledAssets,
    ]
  );

  return <SiteAssetsContext.Provider value={value}>{children}</SiteAssetsContext.Provider>;
};

export function useSiteAssets(): SiteAssetsContextValue {
  const ctx = useContext(SiteAssetsContext);
  if (!ctx) {
    throw new Error('useSiteAssets must be used within a SiteAssetsProvider');
  }
  return ctx;
}
