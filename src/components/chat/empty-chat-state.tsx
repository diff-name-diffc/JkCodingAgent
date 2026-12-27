import { ArrowUpRight } from "lucide-react";
import { cn } from "../../lib/cn";
import { PLAIN_CHAT_EMPTY_STATE } from "./chat-empty-content";
import { ChatWelcomeHeading } from "./chat-welcome-heading";

export interface EmptyChatStateProps {
  onPickPrompt: (prompt: string) => void;
  prompts?: string[];
  title?: string;
  copy?: string;
  className?: string;
}

export function EmptyChatState({
  onPickPrompt,
  prompts = PLAIN_CHAT_EMPTY_STATE.prompts,
  title = PLAIN_CHAT_EMPTY_STATE.title,
  copy = PLAIN_CHAT_EMPTY_STATE.copy,
  className,
}: EmptyChatStateProps) {
  return (
    <div
      className={cn(
        "@container chat-scroll flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 py-4 sm:py-8 short-height:py-2",
        className,
      )}
    >
      <div className="my-auto flex w-full max-w-2xl flex-col items-center animate-fade-in">
        <ChatWelcomeHeading title={title} copy={copy} />
        <ul className="mt-7 grid w-full grid-cols-1 gap-2.5 p-0 @lg:grid-cols-2" role="list">
          {prompts.map((prompt) => (
            <li key={prompt} className="min-w-0">
              <button
                type="button"
                onClick={() => onPickPrompt(prompt)}
                className="group flex min-h-14 w-full items-start justify-between gap-3 rounded-xl border border-border-subtle bg-card px-3.5 py-3 text-left text-xs leading-5 text-foreground-secondary transition-colors hover:border-primary-border hover:bg-card hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span className="min-w-0 flex-1 text-pretty">{prompt}</span>
                <ArrowUpRight
                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
                  aria-hidden="true"
                />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
