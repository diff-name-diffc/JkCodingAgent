import type { PythonCodeRunRecord, PythonCodeRunTarget } from "../../types";
import { PythonRunDrawer } from "../dispatcher-chat/PythonRunDrawer";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../ui/sheet";

interface ChatPageOverlaysProps {
  pythonDrawerOpen: boolean;
  pythonTarget: PythonCodeRunTarget | null;
  pythonRecord: PythonCodeRunRecord | null;
  pythonRunning: boolean;
  onClosePython: () => void;
  onRunPython: (target: PythonCodeRunTarget) => Promise<void>;
  onStopPython: (runId: string) => Promise<unknown>;
  onClearPython: (target: PythonCodeRunTarget) => Promise<void>;
}

export function ChatPageOverlays({
  pythonDrawerOpen,
  pythonTarget,
  pythonRecord,
  pythonRunning,
  onClosePython,
  onRunPython,
  onStopPython,
  onClearPython,
}: ChatPageOverlaysProps) {
  return (
    <Sheet open={pythonDrawerOpen} onOpenChange={(open) => !open && onClosePython()}>
      <SheetContent aria-label="Python 运行详情">
        <SheetTitle className="sr-only">Python 运行详情</SheetTitle>
        <SheetDescription className="sr-only">
          查看 Python 代码块的运行状态、输出与教学解释
        </SheetDescription>
        <PythonRunDrawer
          target={pythonTarget}
          record={pythonRecord}
          running={pythonRunning}
          onClose={onClosePython}
          onRun={onRunPython}
          onStop={onStopPython}
          onClear={onClearPython}
        />
      </SheetContent>
    </Sheet>
  );
}
