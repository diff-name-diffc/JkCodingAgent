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

export function ProviderIcon({
  url,
  name,
  size = 20,
}: {
  url: string;
  name: string;
  size?: number;
}) {
  const host = hostnameOf(url);
  if (host.includes("openai.com")) {
    return (
      <img
        src={chatgptLogo}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-md object-contain"
      />
    );
  }
  if (host.includes("anthropic.com")) {
    return (
      <img
        src={claudeLogo}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-md object-contain"
      />
    );
  }
  const letter = (name.trim() || host.replace(/^www\./, "") || "?").trim().charAt(0).toUpperCase();
  if (letter === "?" && !name.trim() && !host) {
    return (
      <Server
        className="shrink-0 text-muted-foreground"
        size={size}
        strokeWidth={1.5}
        aria-hidden="true"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-lg bg-primary-soft font-semibold text-primary"
      style={{ width: size + 8, height: size + 8, fontSize: Math.round(size * 0.55) }}
    >
      {letter}
    </span>
  );
}
