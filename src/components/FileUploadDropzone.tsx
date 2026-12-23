import { useRef, useState } from 'react';
import {
  Upload,
  FileText,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  X,
  HardDrive,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  validateFile,
  formatFileSize,
  uploadManagedFile,
  UploadOptions,
  FileAssetRecord,
} from '@/lib/storageService';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

interface FileUploadDropzoneProps {
  label: string;
  helperText?: string;
  acceptExtensions?: string[];
  acceptMimeTypes?: string[];
  maxSizeMB?: number;
  uploadOptions?: UploadOptions;
  /**
   * When true, files are uploaded immediately upon selection/drop and `onUploaded` is invoked.
   * When false, the selected File object is returned via `onFileSelected` for deferred upload on form submit.
   */
  autoUpload?: boolean;
  selectedFile?: File | null;
  existingFileName?: string;
  existingFileUrl?: string;
  compact?: boolean;
  disabled?: boolean;
  onFileSelected?: (file: File | null) => void;
  onUploaded?: (asset: FileAssetRecord) => void;
}

export default function FileUploadDropzone({
  label,
  helperText,
  acceptExtensions = ['.pdf', '.docx'],
  acceptMimeTypes,
  maxSizeMB = 10,
  uploadOptions,
  autoUpload = false,
  selectedFile = null,
  existingFileName,
  existingFileUrl,
  compact = false,
  disabled = false,
  onFileSelected,
  onUploaded,
}: FileUploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stageText, setStageText] = useState('');
  const [uploadedAsset, setUploadedAsset] = useState<FileAssetRecord | null>(null);

  const isImageAccept = acceptExtensions.some((ext) =>
    ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext.toLowerCase())
  );

  const processFile = async (file: File) => {
    setErrorMsg(null);
    const check = validateFile(file, {
      acceptExtensions,
      acceptMimeTypes,
      maxSizeMB,
    });

    if (check.valid === false && 'error' in check) {
      setErrorMsg(check.error);
      toast.error(check.error);
      return;
    }

    onFileSelected?.(file);

    if (autoUpload && uploadOptions) {
      setIsUploading(true);
      setProgress(5);
      setStageText('Preparing Firebase upload...');
      try {
        const result = await uploadManagedFile(file, uploadOptions, {
          onProgress: (pct, stage) => {
            setProgress(pct);
            if (stage) setStageText(stage);
          },
          onCancelHandle: (fn) => {
            cancelRef.current = fn;
          },
        });
        setUploadedAsset(result.asset);
        onUploaded?.(result.asset);
        toast.success('Uploaded to Firebase Cloud Storage');
      } catch (err: any) {
        const message =
          err?.message || 'Upload failed. Check your connection and Firebase Storage rules.';
        setErrorMsg(message);
        if (!message.includes('cancelled')) {
          toast.error(message);
        }
      } finally {
        setIsUploading(false);
        cancelRef.current = null;
      }
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (disabled || isUploading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  const handleCancelUpload = () => {
    cancelRef.current?.();
    setIsUploading(false);
    setProgress(0);
    setStageText('');
    toast.info('Upload cancelled');
  };

  const handleClear = () => {
    setUploadedAsset(null);
    setErrorMsg(null);
    setProgress(0);
    onFileSelected?.(null);
  };

  const activeName =
    uploadedAsset?.originalName || selectedFile?.name || existingFileName || null;
  const activeSize = uploadedAsset?.sizeBytes || selectedFile?.size || null;
  const previewUrl =
    uploadedAsset?.downloadUrl ||
    (isImageAccept && existingFileUrl && (/^https?:\/\//i.test(existingFileUrl) || existingFileUrl.startsWith('/') || existingFileUrl.startsWith('blob:'))
      ? existingFileUrl
      : null);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">{label}</span>
        {uploadOptions && (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-muted-foreground">
            <HardDrive className="h-3.5 w-3.5 text-primary" />
            Firebase Cloud Storage
          </span>
        )}
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled && !isUploading) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={cn(
          'relative rounded-lg border-2 border-dashed transition-colors',
          compact ? 'p-4' : 'p-6',
          isDragging
            ? 'border-primary bg-primary/5'
            : errorMsg
            ? 'border-destructive/60 bg-destructive/5'
            : 'border-border bg-muted/25 hover:bg-muted/40',
          disabled && 'opacity-60 pointer-events-none'
        )}
      >
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          accept={acceptExtensions.join(',')}
          onChange={handleInputChange}
          disabled={disabled || isUploading}
        />

        {isUploading ? (
          <div className="space-y-3 py-1">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <RefreshCw className="h-4 w-4 text-primary animate-spin shrink-0" />
                <span className="truncate">{stageText || 'Uploading...'}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs font-mono font-semibold text-primary tabular-nums">
                  {progress}%
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleCancelUpload}
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                >
                  Cancel
                </Button>
              </div>
            </div>
            <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
              <div
                className="h-full bg-primary transition-all duration-200 rounded-full"
                style={{ width: `${Math.max(4, progress)}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center text-center">
            {previewUrl && isImageAccept ? (
              <div className="mb-3 overflow-hidden rounded-md border border-border bg-card max-h-32">
                <img
                  src={previewUrl}
                  alt={activeName || 'Uploaded preview'}
                  className="h-28 w-auto object-cover"
                />
              </div>
            ) : (
              <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-card border border-border text-primary shadow-xs">
                {isImageAccept ? (
                  <ImageIcon className="h-5 w-5" />
                ) : (
                  <Upload className="h-5 w-5" />
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-1.5 text-sm">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="font-semibold text-primary hover:underline cursor-pointer"
              >
                {activeName ? 'Replace file' : 'Click to upload'}
              </button>
              <span className="text-muted-foreground">or drag and drop</span>
            </div>

            <p className="mt-1 text-xs text-muted-foreground">
              {helperText ||
                `${acceptExtensions.map((e) => e.replace('.', '').toUpperCase()).join(', ')} · Max ${maxSizeMB} MB`}
            </p>

            {activeName && (
              <div className="mt-3 inline-flex max-w-full items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-xs text-foreground shadow-xs">
                {uploadedAsset ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <FileText className="h-3.5 w-3.5 text-primary shrink-0" />
                )}
                <span className="truncate font-medium max-w-[220px] sm:max-w-[320px]">
                  {activeName}
                </span>
                {activeSize ? (
                  <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                    ({formatFileSize(activeSize)})
                  </span>
                ) : null}
                {!autoUpload && (
                  <button
                    type="button"
                    onClick={handleClear}
                    className="ml-1 text-muted-foreground hover:text-destructive"
                    aria-label="Remove selected file"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
}
