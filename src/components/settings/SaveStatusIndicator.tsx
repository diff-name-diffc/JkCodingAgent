import { useSyncExternalStore } from "react";
import { Check, Loader2, PencilLine, RotateCw } from "lucide-react";
import { useAhaSettings } from "./use-aha-settings";
import { aggregateSaveStatuses } from "./save-status";
import { flushAllSaveSources, getSaveSourcesSnapshot, subscribeSaveSources } from "./save-sources";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

export function SaveStatusIndicator() {
  const store = useAhaSettings();
  const sources = useSyncExternalStore(subscribeSaveSources, getSaveSourcesSnapshot);
  const status = aggregateSaveStatuses(
    {
      loading: store.loading,
      dirty: store.dirty,
      hasError: store.saveError != null,
    },
    sources,
  );

  if (status === "loading") return null;

  if (status === "error") {
    return (
      <div className="flex items-center gap-1.5" role="status">
        <Badge variant="danger">保存失败</Badge>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-6 px-1.5 text-2xs"
          onClick={() => {
            void store.flush();
            void flushAllSaveSources();
          }}
          title="重新保存全部未落盘修改"
        >
          <RotateCw className="size-3" aria-hidden="true" />
          重试
        </Button>
      </div>
    );
  }

  if (status === "saving") {
    return (
      <Badge variant="primary" role="status">
        <Loader2
          className="motion-safe:animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        保存中…
      </Badge>
    );
  }

  if (status === "unsaved") {
    return (
      <Badge variant="warning" role="status">
        <PencilLine aria-hidden="true" />
        未保存
      </Badge>
    );
  }

  return (
    <Badge variant="neutral" role="status">
      <Check aria-hidden="true" />
      已保存
    </Badge>
  );
}
