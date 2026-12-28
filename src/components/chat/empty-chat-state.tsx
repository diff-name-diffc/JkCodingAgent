import { ArrowUpRight, MessageSquareText } from "lucide-react";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/empty-state";

export interface ChatEmptyStateContent {
  title?: string;
  copy?: string;
  prompts?: string[];
}

export function EmptyChatState({
  onPickPrompt,
  prompts = [],
  title = "开始对话",
  copy,
}: ChatEmptyStateContent & { onPickPrompt: (prompt: string) => void }) {
  return (
    <div className="chat-scroll flex min-h-0 grow overflow-y-auto px-4 py-3">
      <EmptyState
        className="m-auto w-full max-w-md px-0 py-3 [&_h2]:text-xl [&_p]:text-sm"
        icon={<MessageSquareText />}
        title={title}
        description={copy}
        action={
          prompts.length > 0 && (
            <div className="flex w-full flex-col gap-1.5">
              {prompts.map((prompt) => (
                <Button
                  key={prompt}
                  variant="ghost"
                  className="h-auto min-h-control-md w-full shrink justify-between gap-3 whitespace-normal border border-border-subtle bg-card px-3 py-2 text-left font-normal shadow-xs hover:border-primary-border hover:bg-primary-subtle hover:text-link"
                  onClick={() => onPickPrompt(prompt)}
                >
                  {prompt}
                  <ArrowUpRight className="text-muted-foreground" />
                </Button>
              ))}
            </div>
          )
        }
      />
    </div>
  );
}
