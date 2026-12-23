import { useState, useEffect, useMemo } from 'react';
import { collection, getDocs, query, orderBy } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/lib/AuthContext';
import {
  useSiteAssets,
  SITE_ASSET_SLOTS,
  SiteAssetSlotDefinition,
  SyncBundledProgress,
} from '@/lib/SiteAssetsContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  HardDrive,
  Search,
  Eye,
  Trash2,
  Copy,
  Download,
  FileText,
  Image as ImageIcon,
  Database,
  ShieldCheck,
  Lock,
  Unlock,
  Upload,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  CloudUpload,
  RotateCcw,
  Sparkles,
  FileArchive,
  Loader2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
} from 'recharts';
import { format } from 'date-fns';
import { toast } from 'sonner';
import FileUploadDropzone from '@/components/FileUploadDropzone';
import {
  FileAssetRecord,
  FileAssetCategory,
  FileAccessTier,
  CATEGORY_LABELS,
  ACCESS_TIER_LABELS,
  DEMO_FILE_ASSETS,
  formatFileSize,
  deleteManagedFile,
} from '@/lib/storageService';

const STORAGE_RULES_SNIPPET = `firebase deploy --only storage`;

interface FileStorageManagerProps {
  onAssetsUpdated?: (assets: FileAssetRecord[]) => void;
}

export default function FileStorageManager({ onAssetsUpdated }: FileStorageManagerProps) {
  const { user, profile, isDemoMode } = useAuth();
  const {
    siteAssets,
    getAssetUrl,
    isHostedInFirebase,
    saveSiteAssetFromUpload,
    resetSiteAsset,
    syncAllBundledAssets,
  } = useSiteAssets();

  const [assets, setAssets] = useState<FileAssetRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterTier, setFilterTier] = useState<string>('all');

  const [previewAsset, setPreviewAsset] = useState<FileAssetRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FileAssetRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [uploadCategory, setUploadCategory] = useState<FileAssetCategory>('published_pdf');
  const [uploadTier, setUploadTier] = useState<FileAccessTier>('open_access');
  const [showRulesModal, setShowRulesModal] = useState(false);

  // Site asset management state
  const [replaceSlot, setReplaceSlot] = useState<SiteAssetSlotDefinition | null>(null);
  const [resetSlotTarget, setResetSlotTarget] = useState<SiteAssetSlotDefinition | null>(null);
  const [isResettingSlot, setIsResettingSlot] = useState(false);
  const [isSyncingBundled, setIsSyncingBundled] = useState(false);
  const [syncProgress, setSyncProgress] = useState<SyncBundledProgress | null>(null);

  const fetchAssets = async () => {
    setLoading(true);
    try {
      if (isDemoMode) {
        setAssets(DEMO_FILE_ASSETS);
        onAssetsUpdated?.(DEMO_FILE_ASSETS);
        setLoading(false);
        return;
      }

      const q = query(collection(db, 'file_assets'), orderBy('uploadedAt', 'desc'));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<FileAssetRecord, 'id'>),
      }));
      setAssets(list);
      onAssetsUpdated?.(list);
    } catch (error) {
      console.error('Error loading file_assets:', error);
      toast.error('Could not load file storage catalog.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAssets();
  }, [isDemoMode]);

  const bundledSlots = useMemo(
    () => SITE_ASSET_SLOTS.filter((slot) => Boolean(slot.defaultUrl)),
    []
  );

  const syncedBundledCount = useMemo(
    () => bundledSlots.filter((slot) => isHostedInFirebase(slot.slotKey)).length,
    [bundledSlots, isHostedInFirebase]
  );

  const unsyncedBundledCount = bundledSlots.length - syncedBundledCount;

  const stats = useMemo(() => {
    const totalBytes = assets.reduce((sum, a) => sum + (a.sizeBytes || 0), 0);
    const publicationFiles = assets.filter(
      (a) => a.category === 'published_pdf' || a.category === 'manuscript'
    );
    const protectedCount = assets.filter(
      (a) => a.accessTier === 'subscription' || a.accessTier === 'private'
    ).length;

    const categoryTotals: Record<string, { name: string; sizeMB: number; count: number }> = {};
    for (const item of assets) {
      const label = CATEGORY_LABELS[item.category] || item.category;
      if (!categoryTotals[label]) {
        categoryTotals[label] = { name: label, sizeMB: 0, count: 0 };
      }
      categoryTotals[label].sizeMB += (item.sizeBytes || 0) / (1024 * 1024);
      categoryTotals[label].count += 1;
    }

    const chartData = Object.values(categoryTotals)
      .map((entry) => ({
        ...entry,
        sizeMB: Number(entry.sizeMB.toFixed(2)),
      }))
      .sort((a, b) => b.sizeMB - a.sizeMB);

    return {
      totalBytes,
      totalCount: assets.length,
      publicationCount: publicationFiles.length,
      publicationBytes: publicationFiles.reduce((sum, a) => sum + (a.sizeBytes || 0), 0),
      protectedCount,
      chartData,
    };
  }, [assets]);

  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return assets.filter((asset) => {
      const matchesCategory = filterCategory === 'all' || asset.category === filterCategory;
      const matchesTier = filterTier === 'all' || asset.accessTier === filterTier;
      const matchesSearch =
        !q ||
        asset.originalName.toLowerCase().includes(q) ||
        asset.fileName.toLowerCase().includes(q) ||
        (asset.ownerName || '').toLowerCase().includes(q) ||
        (asset.storagePath || '').toLowerCase().includes(q);
      return matchesCategory && matchesTier && matchesSearch;
    });
  }, [assets, searchQuery, filterCategory, filterTier]);

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Copied to clipboard');
    } catch {
      toast.error('Could not copy to clipboard');
    }
  };

  const handleSyncAllBundled = async () => {
    if (!user) {
      toast.error('Please sign in as an administrator to sync assets.');
      return;
    }
    setIsSyncingBundled(true);
    setSyncProgress(null);
    try {
      const result = await syncAllBundledAssets(
        {
          uid: user.uid,
          name: profile?.displayName || user.email || 'Editorial Admin',
        },
        (progress) => setSyncProgress(progress)
      );

      if (result.syncedCount > 0) {
        toast.success(
          `Synced ${result.syncedCount} website asset${result.syncedCount === 1 ? '' : 's'} to Firebase Cloud Storage.`
        );
        await fetchAssets();
      } else if (result.failedSlots.length === 0) {
        toast.info('All bundled website assets are already hosted in Firebase Storage.');
      }

      if (result.failedSlots.length > 0) {
        toast.error(
          `${result.failedSlots.length} asset${result.failedSlots.length === 1 ? '' : 's'} failed to sync. Ensure Firebase Storage rules are deployed.`
        );
      }
    } catch (err: any) {
      console.error('Error syncing bundled assets:', err);
      toast.error(err?.message || 'Failed to sync bundled website assets.');
    } finally {
      setIsSyncingBundled(false);
      setSyncProgress(null);
    }
  };

  const handleConfirmResetSlot = async () => {
    if (!resetSlotTarget) return;
    setIsResettingSlot(true);
    try {
      await resetSiteAsset(resetSlotTarget.slotKey);
      toast.success(
        resetSlotTarget.optional
          ? `${resetSlotTarget.label} removed.`
          : `${resetSlotTarget.label} reverted to bundled local default.`
      );
      setResetSlotTarget(null);
    } catch (err) {
      console.error('Error resetting site asset:', err);
      toast.error('Failed to reset website asset.');
    } finally {
      setIsResettingSlot(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const res = await deleteManagedFile(deleteTarget, isDemoMode);
      const updated = assets.filter((a) => a.id !== deleteTarget.id);
      setAssets(updated);
      onAssetsUpdated?.(updated);
      if (previewAsset?.id === deleteTarget.id) setPreviewAsset(null);
      setDeleteTarget(null);
      if (res.note) {
        toast.info(res.note);
      } else {
        toast.success('File deleted from Firebase Storage and catalog');
      }
    } catch (error) {
      console.error('Delete file error:', error);
      toast.error('Failed to delete file.');
    } finally {
      setIsDeleting(false);
    }
  };

  const getCategoryIcon = (category: FileAssetCategory) => {
    switch (category) {
      case 'site_branding':
      case 'site_banner':
      case 'avatar':
      case 'event_banner':
      case 'supplementary_figure':
        return <ImageIcon className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />;
      case 'template':
        return <FileArchive className="h-4 w-4 text-violet-600 dark:text-violet-400 shrink-0" />;
      case 'ethics_approval':
        return <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
      case 'supplementary_dataset':
        return <Database className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />;
      default:
        return <FileText className="h-4 w-4 text-primary shrink-0" />;
    }
  };

  const getAcceptForCategory = (cat: FileAssetCategory): string[] => {
    if (
      cat === 'site_branding' ||
      cat === 'site_banner' ||
      cat === 'avatar' ||
      cat === 'event_banner' ||
      cat === 'supplementary_figure'
    ) {
      return ['.png', '.jpg', '.jpeg', '.webp', '.svg'];
    }
    if (cat === 'template') return ['.docx', '.doc', '.zip'];
    if (cat === 'published_pdf') return ['.pdf'];
    if (cat === 'manuscript') return ['.pdf', '.docx', '.doc'];
    return ['.pdf', '.docx', '.csv', '.xlsx', '.zip', '.png', '.jpg'];
  };

  return (
    <div className="space-y-6">
      {/* Header & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-editorial text-2xl font-bold text-foreground">
            Firebase Storage &amp; Website Assets
          </h2>
          <p className="text-sm text-muted-foreground">
            Centralized Firebase Cloud Storage for journal branding, banners, templates, manuscripts, PDFs, and media.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowRulesModal(true)}>
            <ShieldCheck className="h-4 w-4 mr-1.5" />
            Storage Rules
          </Button>
          <Button variant="outline" size="sm" onClick={fetchAssets} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setIsUploadModalOpen(true)}>
            <Upload className="h-4 w-4 mr-1.5" />
            Upload File
          </Button>
        </div>
      </div>

      {/* Firebase Storage Connection Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex items-start gap-3">
          <div className="rounded-md bg-primary/10 p-2.5 text-primary shrink-0">
            <HardDrive className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-foreground">Firebase Cloud Storage</p>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> Unified Storage Active
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5 font-mono">
              Bucket: myfirebasae-e35f2.firebasestorage.app
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              All website assets, author templates, private manuscripts, Open Access / Subscription PDFs, avatars, and event banners are hosted directly in Firebase Cloud Storage.
            </p>
          </div>
        </div>
      </div>

      {/* Website Assets & Branding Section */}
      <Card className="border-border bg-card shadow-sm">
        <CardHeader className="bg-muted/35 border-b border-border">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                <CardTitle className="font-editorial text-xl text-foreground">
                  Website Assets, Branding &amp; Templates
                </CardTitle>
              </div>
              <CardDescription className="mt-1">
                Manage the live hero artwork, journal logo, social share image, and downloadable manuscript templates. Every slot safely falls back to bundled assets until synced or replaced.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-mono text-muted-foreground">
                {syncedBundledCount}/{bundledSlots.length} default assets in Firebase
              </span>
              <Button
                size="sm"
                onClick={handleSyncAllBundled}
                disabled={isSyncingBundled || unsyncedBundledCount === 0}
              >
                {isSyncingBundled ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                    Syncing...
                  </>
                ) : unsyncedBundledCount === 0 ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 mr-1.5" />
                    All Bundled Assets Synced
                  </>
                ) : (
                  <>
                    <CloudUpload className="h-4 w-4 mr-1.5" />
                    Sync All Bundled Assets to Firebase ({unsyncedBundledCount})
                  </>
                )}
              </Button>
            </div>
          </div>

          {isSyncingBundled && syncProgress && (
            <div className="mt-4 space-y-1.5 rounded-md border border-primary/20 bg-primary/5 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">
                  Uploading {syncProgress.currentLabel} ({Math.min(syncProgress.completed + 1, syncProgress.total)} of {syncProgress.total})
                </span>
                <span className="font-mono text-primary font-semibold">{syncProgress.percent}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-200"
                  style={{ width: `${syncProgress.percent}%` }}
                />
              </div>
            </div>
          )}
        </CardHeader>

        <CardContent className="p-5">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {SITE_ASSET_SLOTS.map((slot) => {
              const record = siteAssets[slot.slotKey];
              const hosted = isHostedInFirebase(slot.slotKey);
              const resolvedUrl = getAssetUrl(slot.slotKey);

              return (
                <div
                  key={slot.slotKey}
                  className="flex flex-col justify-between rounded-lg border border-border bg-background overflow-hidden"
                >
                  {/* Visual Preview */}
                  <div className="relative h-32 w-full bg-muted/40 border-b border-border flex items-center justify-center overflow-hidden">
                    {slot.isImage ? (
                      resolvedUrl ? (
                        <img
                          src={resolvedUrl}
                          alt={slot.label}
                          className={
                            slot.slotKey === 'journal_logo'
                              ? 'max-h-20 max-w-[80%] object-contain p-2'
                              : 'h-full w-full object-cover'
                          }
                        />
                      ) : (
                        <div className="text-center px-4">
                          <ImageIcon className="h-7 w-7 text-muted-foreground/60 mx-auto mb-1" />
                          <p className="text-[11px] text-muted-foreground">
                            Text wordmark active (no logo uploaded)
                          </p>
                        </div>
                      )
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-1.5 px-4 text-center">
                        <div className="rounded-lg bg-violet-500/10 p-3 text-violet-600 dark:text-violet-400">
                          {slot.slotKey === 'template_latex_zip' ? (
                            <FileArchive className="h-6 w-6" />
                          ) : (
                            <FileText className="h-6 w-6" />
                          )}
                        </div>
                        <span className="text-[11px] font-mono text-muted-foreground truncate max-w-[220px]">
                          {record?.fileName || slot.defaultFileName}
                        </span>
                      </div>
                    )}

                    {/* Hosting Status Indicator */}
                    <div className="absolute top-2 right-2">
                      {hosted ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/95 px-2.5 py-0.5 text-[10px] font-semibold text-white shadow-xs">
                          <CheckCircle2 className="h-3 w-3" />
                          Firebase Storage
                        </span>
                      ) : slot.optional ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-muted/95 border border-border px-2.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                          Optional Slot
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/95 px-2.5 py-0.5 text-[10px] font-semibold text-white shadow-xs">
                          Local Fallback
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Card Details */}
                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-foreground">{slot.label}</p>
                      <p className="text-[11px] font-medium text-primary mt-0.5">
                        {slot.usageLocation}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                        {slot.description}
                      </p>

                      {record && (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground font-mono">
                          <span>{formatFileSize(record.sizeBytes)}</span>
                          <span>
                            Updated {format(new Date(record.updatedAt), 'MMM d, yyyy')}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-2 border-t border-border">
                      <Button
                        size="sm"
                        variant={hosted ? 'outline' : 'default'}
                        className="flex-1 h-8 text-xs"
                        onClick={() => setReplaceSlot(slot)}
                      >
                        <Upload className="h-3.5 w-3.5 mr-1.5" />
                        {hosted ? 'Replace' : slot.optional ? 'Upload Logo' : 'Upload to Firebase'}
                      </Button>

                      {resolvedUrl && (
                        <a
                          href={resolvedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                          title="Open current asset"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}

                      {hosted && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          title={slot.optional ? 'Remove logo' : 'Reset to bundled default'}
                          onClick={() => setResetSlotTarget(slot)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-border bg-card shadow-xs">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Total Stored Volume
            </p>
            <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-foreground">
              {formatFileSize(stats.totalBytes)}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {stats.totalCount} indexed Firebase file{stats.totalCount === 1 ? '' : 's'}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Website Assets Synced
            </p>
            <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-foreground">
              {syncedBundledCount} / {bundledSlots.length}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {isHostedInFirebase('journal_logo') ? 'Custom logo active' : 'Default wordmark active'}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Manuscripts &amp; PDFs
            </p>
            <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-foreground">
              {stats.publicationCount}
            </p>
            <p className="text-xs text-muted-foreground mt-1 font-mono">
              {formatFileSize(stats.publicationBytes)} stored
            </p>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Protected Assets
            </p>
            <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-foreground">
              {stats.protectedCount}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Subscription &amp; private editorial files
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Category Distribution Chart */}
      {stats.chartData.length > 0 && (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="font-editorial text-lg text-foreground">
              Firebase Storage Footprint by Category (MB)
            </CardTitle>
            <CardDescription>
              Cumulative file volume across site assets, templates, manuscripts, published PDFs, and media.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.chartData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} unit=" MB" />
                  <RechartsTooltip
                    contentStyle={{
                      backgroundColor: 'var(--card)',
                      borderColor: 'var(--border)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="sizeMB" name="Size (MB)" fill="var(--primary)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Unified File Catalog Table */}
      <Card className="border-border bg-card shadow-sm">
        <CardHeader className="bg-muted/35 border-b border-border space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="font-editorial text-xl text-foreground">
                Firebase Cloud Storage Catalog
              </CardTitle>
              <CardDescription>
                Browse, preview, copy links, or remove uploaded files indexed in Firestore.
              </CardDescription>
            </div>
            <span className="text-xs font-mono text-muted-foreground">
              Showing {filteredAssets.length} of {assets.length}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search file, path, or uploader..."
                className="pl-9 bg-background"
              />
            </div>

            <Select value={filterCategory} onValueChange={(v) => setFilterCategory(v || 'all')}>
              <SelectTrigger className="bg-background">
                <SelectValue placeholder="All Categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {(Object.keys(CATEGORY_LABELS) as FileAssetCategory[]).map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={filterTier} onValueChange={(v) => setFilterTier(v || 'all')}>
              <SelectTrigger className="bg-background">
                <SelectValue placeholder="All Access Tiers" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Access Tiers</SelectItem>
                {(Object.keys(ACCESS_TIER_LABELS) as FileAccessTier[]).map((tier) => (
                  <SelectItem key={tier} value={tier}>
                    {ACCESS_TIER_LABELS[tier]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {loading ? (
            <div className="p-10 text-center text-sm text-muted-foreground">
              Loading Firebase file catalog...
            </div>
          ) : filteredAssets.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-medium text-foreground">No matching files found</p>
              <p className="text-xs text-muted-foreground">
                Sync bundled website assets or upload a manuscript, PDF, avatar, or banner to populate the library.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/30">
                  <TableRow>
                    <TableHead>File</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Access Tier</TableHead>
                    <TableHead>Size</TableHead>
                    <TableHead>Uploaded</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredAssets.map((asset) => (
                    <TableRow key={asset.id}>
                      <TableCell>
                        <div className="flex items-start gap-2.5 max-w-[280px]">
                          <div className="mt-0.5">{getCategoryIcon(asset.category)}</div>
                          <div className="min-w-0">
                            <p className="font-medium text-foreground text-sm truncate">
                              {asset.originalName}
                            </p>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {asset.ownerName || 'Editorial Staff'}
                              {asset.versionNumber ? ` · v${asset.versionNumber}` : ''}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {CATEGORY_LABELS[asset.category] || asset.category}
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium ${
                            asset.accessTier === 'open_access' || asset.accessTier === 'public'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : asset.accessTier === 'subscription'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-muted-foreground'
                          }`}
                        >
                          {asset.accessTier === 'open_access' || asset.accessTier === 'public' ? (
                            <Unlock className="h-3 w-3" />
                          ) : (
                            <Lock className="h-3 w-3" />
                          )}
                          {ACCESS_TIER_LABELS[asset.accessTier] || asset.accessTier}
                        </span>
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums text-muted-foreground">
                        {formatFileSize(asset.sizeBytes)}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {asset.uploadedAt
                          ? format(new Date(asset.uploadedAt), 'MMM d, yyyy')
                          : '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            title="Preview file"
                            onClick={() => setPreviewAsset(asset)}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            title="Copy URL"
                            onClick={() => handleCopyUrl(asset.downloadUrl)}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                          <a
                            href={asset.downloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            download={asset.originalName}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                            title="Download file"
                          >
                            <Download className="h-4 w-4" />
                          </a>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            title="Delete file"
                            onClick={() => setDeleteTarget(asset)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Replace / Upload Website Asset Modal */}
      <Dialog open={Boolean(replaceSlot)} onOpenChange={(o) => !o && setReplaceSlot(null)}>
        <DialogContent className="sm:max-w-[540px]">
          <DialogHeader>
            <DialogTitle className="font-editorial text-xl">
              Update {replaceSlot?.label}
            </DialogTitle>
            <DialogDescription>
              {replaceSlot?.description} Uploaded files are stored in Firebase Cloud Storage and published immediately across the site.
            </DialogDescription>
          </DialogHeader>

          {replaceSlot && user && (
            <div className="py-2">
              <FileUploadDropzone
                label={`Upload ${replaceSlot.label}`}
                helperText={`Used in: ${replaceSlot.usageLocation}`}
                acceptExtensions={replaceSlot.acceptExtensions}
                acceptMimeTypes={replaceSlot.acceptMimeTypes}
                maxSizeMB={replaceSlot.maxSizeMB}
                autoUpload
                existingFileUrl={replaceSlot.isImage ? getAssetUrl(replaceSlot.slotKey) || undefined : undefined}
                existingFileName={siteAssets[replaceSlot.slotKey]?.fileName}
                uploadOptions={{
                  category: replaceSlot.category,
                  accessTier: 'public',
                  ownerUid: user.uid,
                  ownerName: profile?.displayName || user.email || 'Editorial Admin',
                  linkedEntityType: 'site',
                  linkedEntityId: replaceSlot.slotKey,
                  isDemoMode,
                }}
                onUploaded={async (asset) => {
                  try {
                    await saveSiteAssetFromUpload(replaceSlot.slotKey, asset, {
                      uid: user.uid,
                      name: profile?.displayName || user.email || 'Editorial Admin',
                    });
                    const updated = [asset, ...assets];
                    setAssets(updated);
                    onAssetsUpdated?.(updated);
                    toast.success(`${replaceSlot.label} updated in Firebase Storage.`);
                    setReplaceSlot(null);
                  } catch (err) {
                    console.error('Error saving site asset slot:', err);
                    toast.error('File uploaded, but failed to update site asset registry.');
                  }
                }}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Confirm Reset Site Asset Dialog */}
      <Dialog
        open={Boolean(resetSlotTarget)}
        onOpenChange={(o) => !o && setResetSlotTarget(null)}
      >
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="font-editorial text-xl">
              {resetSlotTarget?.optional ? 'Remove Custom Logo' : 'Revert to Bundled Default'}
            </DialogTitle>
            <DialogDescription>
              {resetSlotTarget?.optional
                ? `Remove the uploaded ${resetSlotTarget.label} from Firebase Storage and return to the clean text masthead wordmark?`
                : `Remove the Firebase-hosted file for ${resetSlotTarget?.label} and revert this slot to the bundled default asset?`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setResetSlotTarget(null)}
              disabled={isResettingSlot}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmResetSlot}
              disabled={isResettingSlot}
            >
              {isResettingSlot ? 'Reverting...' : 'Confirm'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Inline Preview Dialog */}
      <Dialog open={Boolean(previewAsset)} onOpenChange={(o) => !o && setPreviewAsset(null)}>
        <DialogContent className="sm:max-w-[760px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-editorial text-xl truncate pr-6">
              {previewAsset?.originalName}
            </DialogTitle>
            <DialogDescription>
              {previewAsset &&
                `${CATEGORY_LABELS[previewAsset.category]} · ${ACCESS_TIER_LABELS[previewAsset.accessTier]} · ${formatFileSize(previewAsset.sizeBytes)}`}
            </DialogDescription>
          </DialogHeader>

          {previewAsset && (
            <div className="space-y-4 py-2">
              {previewAsset.mimeType.startsWith('image/') ? (
                <div className="rounded-lg border border-border bg-muted/20 p-3 flex justify-center">
                  <img
                    src={previewAsset.downloadUrl}
                    alt={previewAsset.originalName}
                    className="max-h-[420px] w-auto rounded object-contain"
                  />
                </div>
              ) : previewAsset.mimeType === 'application/pdf' ? (
                <div className="h-[420px] w-full rounded-lg border border-border overflow-hidden bg-muted/20">
                  <iframe
                    src={previewAsset.downloadUrl}
                    title={previewAsset.originalName}
                    className="h-full w-full border-0"
                  />
                </div>
              ) : (
                <div className="rounded-lg border border-border bg-muted/30 p-8 text-center space-y-2">
                  <FileText className="h-10 w-10 text-primary mx-auto" />
                  <p className="text-sm font-medium text-foreground">
                    Inline preview is unavailable for <span className="font-mono">{previewAsset.mimeType}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Use the Open File button below to download and inspect this file locally.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-border bg-muted/25 p-3.5 text-xs">
                <div>
                  <span className="text-muted-foreground block">Storage Backend</span>
                  <span className="font-semibold text-foreground">Firebase Cloud Storage</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">Uploaded By</span>
                  <span className="font-semibold text-foreground">{previewAsset.ownerName}</span>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-muted-foreground block">Storage Bucket Path</span>
                  <span className="font-mono text-[11px] text-foreground break-all">
                    {previewAsset.storagePath}
                  </span>
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            {previewAsset && (
              <>
                <Button variant="outline" onClick={() => handleCopyUrl(previewAsset.downloadUrl)}>
                  <Copy className="h-4 w-4 mr-1.5" />
                  Copy URL
                </Button>
                <a
                  href={previewAsset.downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  <ExternalLink className="h-4 w-4 mr-1.5" />
                  Open File
                </a>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="font-editorial text-xl text-destructive">
              Delete Stored File
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to permanently remove <strong>{deleteTarget?.originalName}</strong>? The file will be deleted from Firebase Cloud Storage and its catalog entry removed from Firestore.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={isDeleting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleConfirmDelete} disabled={isDeleting}>
              {isDeleting ? 'Deleting...' : 'Confirm Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Upload Asset Modal */}
      <Dialog open={isUploadModalOpen} onOpenChange={setIsUploadModalOpen}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle className="font-editorial text-xl">Upload to Firebase Storage</DialogTitle>
            <DialogDescription>
              Upload a published PDF, manuscript, supplementary document, or media file directly into Firebase Cloud Storage.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Asset Category</Label>
                <Select
                  value={uploadCategory}
                  onValueChange={(v) => setUploadCategory((v || 'published_pdf') as FileAssetCategory)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(CATEGORY_LABELS) as FileAssetCategory[]).map((cat) => (
                      <SelectItem key={cat} value={cat}>
                        {CATEGORY_LABELS[cat]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Access Tier</Label>
                <Select
                  value={uploadTier}
                  onValueChange={(v) => setUploadTier((v || 'open_access') as FileAccessTier)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(ACCESS_TIER_LABELS) as FileAccessTier[]).map((tier) => (
                      <SelectItem key={tier} value={tier}>
                        {ACCESS_TIER_LABELS[tier]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {user && (
              <FileUploadDropzone
                label="Select or Drop File"
                acceptExtensions={getAcceptForCategory(uploadCategory)}
                maxSizeMB={uploadCategory === 'published_pdf' ? 25 : 20}
                autoUpload
                uploadOptions={{
                  category: uploadCategory,
                  accessTier: uploadTier,
                  ownerUid: user.uid,
                  ownerName: profile?.displayName || user.email || 'Admin',
                  linkedEntityType: 'library',
                  linkedEntityId: `lib-${Date.now()}`,
                  isDemoMode,
                }}
                onUploaded={(asset) => {
                  const updated = [asset, ...assets];
                  setAssets(updated);
                  onAssetsUpdated?.(updated);
                  setIsUploadModalOpen(false);
                }}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Firebase Storage Rules Reference Modal */}
      <Dialog open={showRulesModal} onOpenChange={setShowRulesModal}>
        <DialogContent className="sm:max-w-[580px]">
          <DialogHeader>
            <DialogTitle className="font-editorial text-xl">
              Firebase Storage Security Rules
            </DialogTitle>
            <DialogDescription>
              Deploy the project&apos;s <code className="font-mono text-foreground">storage.rules</code> file to enforce access tiers and size limits in production.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2 text-sm">
            <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-2.5">
              <h4 className="font-semibold text-foreground flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-primary" />
                Deploy storage.rules to Firebase
              </h4>
              <p className="text-xs text-muted-foreground leading-relaxed">
                The <code className="font-mono text-foreground">storage.rules</code> file at the project root protects <code className="font-mono text-foreground">site_assets/</code>, <code className="font-mono text-foreground">templates/</code>, <code className="font-mono text-foreground">manuscripts/</code>, <code className="font-mono text-foreground">supplementary/</code>, <code className="font-mono text-foreground">articles/open_access/</code>, <code className="font-mono text-foreground">articles/subscription/</code>, and <code className="font-mono text-foreground">media/</code>. Paste it in the Firebase Console (Storage → Rules) or run:
              </p>
              <div className="flex items-center justify-between rounded bg-background border border-border px-3 py-2 font-mono text-xs">
                <span>{STORAGE_RULES_SNIPPET}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={() => handleCopyUrl(STORAGE_RULES_SNIPPET)}
                >
                  Copy
                </Button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={() => setShowRulesModal(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
