import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';
import {
  Upload,
  FileSpreadsheet,
  Clock,
  Package,
  Loader2,
  Trash2,
  Pencil,
} from 'lucide-react';
import { logger } from '@lark-apaas/client-toolkit/logger';
import { toast } from 'sonner';

import { selection } from '@client/src/api';
import { Button } from '@client/src/components/ui/button';
import { Card } from '@client/src/components/ui/card';
import { Progress } from '@client/src/components/ui/progress';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@client/src/components/ui/dialog';
import { Input } from '@client/src/components/ui/input';
import type { BatchInfo, BatchRegion } from '@shared/api.interface';
import { getBatchRegionLabel } from '@shared/api.interface';
import BatchRegionTag from '@client/src/components/selection/BatchRegionTag';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

interface ImportProgressViewProps {
  batchId: string;
  batches: BatchInfo[];
}

function ImportProgressView({ batchId, batches }: ImportProgressViewProps) {
  const batch = batches.find((b) => b.id === batchId);
  const status = batch?.status ?? 'processing';
  const total = batch?.totalCount ?? 0;
  const imported = batch?.importedCount ?? 0;

  const statusText = (() => {
    if (status === 'processing') {
      return total > 0
        ? `正在导入... ${imported}/${total}`
        : '正在解析表格...';
    }
    if (status === 'ready') return '导入完成';
    if (status === 'failed') return '导入失败';
    return '处理中...';
  })();

  const percent = (() => {
    if (status === 'processing' && total > 0) {
      return Math.round((imported / total) * 100);
    }
    if (status === 'ready') return 100;
    if (status === 'failed') return 0;
    return 5;
  })();

  return (
    <div className="flex flex-col items-center gap-3 py-2 w-full max-w-sm mx-auto">
      <Loader2 className="h-12 w-12 animate-spin text-primary" />
      <p className="text-base font-medium text-foreground">
        {statusText}
      </p>
      <div className="w-full">
        <Progress value={percent} className="h-2" />
      </div>
      <p className="text-xs text-muted-foreground">
        {status === 'ready'
          ? '导入完成，正在跳转...'
          : status === 'failed'
          ? '导入失败，请检查文件格式后重试'
          : total > 0
          ? `${percent}% · 请稍候`
          : '正在解析，请稍候'}
      </p>
    </div>
  );
}

const HomePage = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [batches, setBatches] = useState<BatchInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [importingBatchId, setImportingBatchId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [deleteBatchId, setDeleteBatchId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [renameBatchId, setRenameBatchId] = useState<string | null>(null);
  const [renameBatchName, setRenameBatchName] = useState('');
  const [renaming, setRenaming] = useState(false);

  const loadBatches = useCallback(async () => {
    setLoading(true);
    try {
      const res = await selection.getBatches();
      setBatches(res.items);
    } catch (error) {
      logger.error('加载批次列表失败', error);
      toast.error('加载批次列表失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  const handleFile = useCallback(
    async (file: File) => {
      if (!file.name.endsWith('.xlsx')) {
        toast.error('请上传 .xlsx 格式的 Excel 文件');
        return;
      }
      setUploading(true);
      try {
        const res = await selection.uploadBatch(file);
        toast.success('文件已上传，正在导入...');
        setImportingBatchId(res.batchId);
        void loadBatches();
      } catch (error) {
        logger.error('上传失败', error);
        const err = error as { response?: { data?: { error?: { message?: string } } } };
        const detail = err.response?.data?.error?.message;
        toast.error(detail ? `上传失败：${detail}` : '上传失败，请检查文件后重试');
        setUploading(false);
      }
    },
    [loadBatches],
  );

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) void handleFile(file);
      e.target.value = '';
    },
    [handleFile],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files?.[0];
      if (file) void handleFile(file);
    },
    [handleFile],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
  }, []);

  useEffect(() => {
    if (!importingBatchId) return;
    let stopped = false;

    const poll = async () => {
      try {
        const res = await selection.getBatches();
        setBatches(res.items);
        const batch = res.items.find((b) => b.id === importingBatchId);
        if (!batch) {
          stopped = true;
          setImportingBatchId(null);
          setUploading(false);
          return;
        }
        if (batch.status === 'ready') {
          stopped = true;
          setImportingBatchId(null);
          setUploading(false);
          toast.success(`导入完成，共 ${batch.importedCount} 个商品`);
          navigate(`/selection/${batch.id}`);
          return;
        }
        if (batch.status === 'failed') {
          stopped = true;
          setImportingBatchId(null);
          setUploading(false);
          toast.error('导入失败，请检查文件格式后重试');
          return;
        }
      } catch (error) {
        logger.error('轮询导入进度失败', error);
      }
      if (!stopped) {
        setTimeout(poll, 500);
      }
    };

    setTimeout(poll, 300);
    return () => {
      stopped = true;
    };
  }, [importingBatchId, navigate]);


  const getProgress = (batch: BatchInfo): number => {
    if (batch.totalCount === 0) return 0;
    const processed =
      (batch.keepCount ?? 0) +
      (batch.discardCount ?? 0) +
      (batch.pendingDecisionCount ?? 0);
    return Math.round((processed / batch.totalCount) * 100);
  };

  const getProcessed = (batch: BatchInfo): number =>
    (batch.keepCount ?? 0) +
    (batch.discardCount ?? 0) +
    (batch.pendingDecisionCount ?? 0);

  const handleDeleteConfirm = useCallback(async () => {
    if (!deleteBatchId) return;
    setDeleting(true);
    try {
      await selection.deleteBatch(deleteBatchId);
      toast.success('删除成功');
      setDeleteBatchId(null);
      void loadBatches();
    } catch (error) {
      logger.error('删除批次失败', error);
      toast.error('删除失败');
    } finally {
      setDeleting(false);
    }
  }, [deleteBatchId, loadBatches]);

  const handleOpenRename = useCallback(
    (batch: BatchInfo) => {
      setRenameBatchId(batch.id);
      setRenameBatchName(batch.fileName);
    },
    [],
  );

  const handleRenameConfirm = useCallback(async () => {
    if (!renameBatchId) return;
    const trimmed = renameBatchName.trim();
    if (!trimmed) {
      toast.error('批次名称不能为空');
      return;
    }
    setRenaming(true);
    try {
      await selection.renameBatch(renameBatchId, trimmed);
      toast.success('重命名成功');
      setRenameBatchId(null);
      void loadBatches();
    } catch (error) {
      logger.error('重命名批次失败', error);
      toast.error('重命名失败，请重试');
    } finally {
      setRenaming(false);
    }
  }, [renameBatchId, renameBatchName, loadBatches]);

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
        {/* 标题区 */}
        <header className="mb-8 text-center sm:text-left">
          <h1 className="text-2xl font-bold text-foreground sm:text-3xl">
            TikTok 巴西站选品
          </h1>
          <p className="mt-2 text-sm text-muted-foreground sm:text-base">
            多手机协同选品，数据实时同步
          </p>
        </header>

        {/* 上传区域 */}
        <Card
          className={`mb-8 cursor-pointer p-8 text-center transition-all hover:shadow-md ${
            dragOver ? 'border-primary bg-primary/5' : ''
          }`}
          onClick={() => fileInputRef.current?.click()}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          data-ai-section-type="card-list"
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              fileInputRef.current?.click();
            }
          }}
          aria-label="上传 Excel 文件"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={handleFileChange}
            disabled={uploading}
          />
          {uploading && importingBatchId ? (
            <ImportProgressView batchId={importingBatchId} batches={batches} />
          ) : uploading ? (
            <div className="flex flex-col items-center gap-3 py-2">
              <Loader2 className="h-12 w-12 animate-spin text-primary" />
              <p className="text-base font-medium text-foreground">
                正在上传...
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 py-2">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
                <Upload className="h-8 w-8 text-primary" />
              </div>
              <div>
                <p className="text-base font-semibold text-foreground">
                  点击或拖拽上传 Excel 文件
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  仅支持 .xlsx 格式
                </p>
              </div>
              <Button size="lg" className="mt-2" disabled={uploading}>
                <FileSpreadsheet className="h-4 w-4" />
                选择文件
              </Button>
            </div>
          )}
        </Card>

        {/* 批次列表 */}
        <section>
          <h2 className="mb-4 text-lg font-semibold text-foreground">
            历史批次
          </h2>
          {loading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : batches.length === 0 ? (
            <Card className="p-10 text-center">
              <Package className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
              <p className="text-muted-foreground">暂无批次，上传 Excel 开始选品</p>
            </Card>
          ) : (
            <div className="space-y-3" data-ai-section-type="card-list">
              {batches.map((batch) => {
                const progress = getProgress(batch);
                const processed = getProcessed(batch);
                return (
                  <Card
                    key={batch.id}
                    className={`p-4 transition-all ${
                      batch.status === 'ready'
                        ? 'cursor-pointer hover:shadow-md active-elevate'
                        : 'cursor-default opacity-90'
                    }`}
                    onClick={() => {
                      if (batch.status === 'ready') {
                        navigate(`/selection/${batch.id}`);
                      }
                    }}
                    role={batch.status === 'ready' ? 'link' : 'article'}
                    tabIndex={batch.status === 'ready' ? 0 : -1}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && batch.status === 'ready') {
                        navigate(`/selection/${batch.id}`);
                      }
                    }}
                    aria-label={`${batch.fileName}（${getBatchRegionLabel(batch.region)}）${batch.status === 'ready' ? '' : batch.status === 'failed' ? '（导入失败）' : '（导入中）'}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                       <div className="min-w-0 flex-1">
                         <div className="flex items-center gap-1.5 min-w-0">
                           <h3 className="truncate text-base font-semibold text-foreground">
                             {batch.fileName}
                           </h3>
                           <BatchRegionTag
                             region={batch.region ?? null}
                             regionSource={batch.regionSource ?? null}
                           />
                         </div>
                         <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                           <Clock className="h-3 w-3" />
                           <span>
                             {dayjs(batch.createdAt).fromNow()}
                           </span>
                           <span className="mx-1">·</span>
                           <Package className="h-3 w-3" />
                           <span>{batch.totalCount} 个商品</span>
                         </div>
                       </div>
                       <Button
                         variant="ghost"
                         size="sm"
                         className="text-muted-foreground hover:text-foreground hover:bg-muted shrink-0"
                         onClick={(e) => {
                           e.stopPropagation();
                           handleOpenRename(batch);
                         }}
                         aria-label={`重命名批次 ${batch.fileName}`}
                       >
                         <Pencil className="h-3.5 w-3.5" />
                         重命名
                       </Button>
                       <Button
                         variant="ghost"
                         size="sm"
                         className="text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
                         onClick={(e) => {
                           e.stopPropagation();
                           setDeleteBatchId(batch.id);
                         }}
                         aria-label={`删除批次 ${batch.fileName}`}
                       >
                         <Trash2 className="h-3.5 w-3.5" />
                         删除
                       </Button>
                     </div>

                    <div className="mt-3">
                      {batch.status === 'processing' ? (
                        <>
                          <div className="mb-1.5 flex items-center justify-between text-xs">
                            <span className="text-muted-foreground flex items-center gap-1">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              正在导入 {batch.importedCount}/{batch.totalCount || '...'}
                            </span>
                            <span className="font-medium text-primary">
                              {batch.totalCount > 0 ? Math.round((batch.importedCount / batch.totalCount) * 100) : 0}%
                            </span>
                          </div>
                          <Progress
                            value={batch.totalCount > 0 ? (batch.importedCount / batch.totalCount) * 100 : 5}
                            className="h-1.5"
                          />
                        </>
                      ) : batch.status === 'failed' ? (
                        <div className="text-xs text-destructive">
                          导入失败
                        </div>
                      ) : (
                        <>
                          <div className="mb-1.5 flex items-center justify-between text-xs">
                            <span className="text-muted-foreground">
                              已处理 {processed} / {batch.totalCount}
                            </span>
                            <span className="font-medium text-primary">
                              {progress}%
                            </span>
                          </div>
                          <Progress value={progress} className="h-1.5" />
                        </>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <span className="inline-flex items-center gap-1 rounded-md bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                        要 {batch.keepCount ?? 0}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
                        弃 {batch.discardCount ?? 0}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
                        待定 {batch.pendingDecisionCount ?? 0}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                        未处理 {batch.untouchedCount ?? 0}
                      </span>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        {/* 删除确认对话框 */}
        <Dialog
          open={deleteBatchId !== null}
          onOpenChange={(open) => {
            if (!open && !deleting) setDeleteBatchId(null);
          }}
        >
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>确认删除批次</DialogTitle>
              <DialogDescription>
                删除后该批次的商品和所有判定记录都会消失，确认删除吗？
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="secondary"
                onClick={() => setDeleteBatchId(null)}
                disabled={deleting}
              >
                取消
              </Button>
              <Button
                variant="destructive"
                onClick={handleDeleteConfirm}
                disabled={deleting}
              >
                {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
                确认删除
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* 重命名对话框 */}
        <Dialog
          open={renameBatchId !== null}
          onOpenChange={(open) => {
            if (!open && !renaming) setRenameBatchId(null);
          }}
        >
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>重命名批次</DialogTitle>
              <DialogDescription>
                修改批次显示名称，不影响商品数据和进度。
              </DialogDescription>
            </DialogHeader>
            <div className="py-2">
              <Input
                value={renameBatchName}
                onChange={(e) => setRenameBatchName(e.target.value)}
                placeholder="请输入新的批次名称"
                maxLength={100}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleRenameConfirm();
                }}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button
                variant="secondary"
                onClick={() => setRenameBatchId(null)}
                disabled={renaming}
              >
                取消
              </Button>
              <Button onClick={handleRenameConfirm} disabled={renaming}>
                {renaming && <Loader2 className="h-4 w-4 animate-spin" />}
                确定
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
};

export default HomePage;
