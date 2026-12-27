import { Server } from "lucide-react";
import chatgptLogo from "../../../assets/chatgpt.svg";
import claudeLogo from "../../../assets/claude.svg";

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

export function ProviderIcon({ url, name }: { url: string; name: string }) {
  const host = hostnameOf(url);
  const logo = host.includes("openai.com")
    ? chatgptLogo
    : host.includes("anthropic.com")
      ? claudeLogo
      : null;
  if (logo)
    return <img src={logo} alt="" className="size-icon-xl shrink-0 rounded-md object-contain" />;
  const letter = (name.trim() || host.replace(/^www\./, "") || "?").trim().charAt(0).toUpperCase();
  if (letter === "?" && !name.trim() && !host) {
    return (
      <Server
        className="size-icon-xl shrink-0 text-muted-foreground"
        strokeWidth={1.5}
        aria-hidden="true"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-control-md shrink-0 items-center justify-center rounded-lg bg-primary-soft text-xs font-semibold text-primary"
    >
      {letter}
    </span>
  );
}
