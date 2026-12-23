import appLogo from "../../assets/app-logo.png";

export function ChatWelcomeHeading({ title, copy }: { title: string; copy: string }) {
  return (
    <div className="flex max-w-lg flex-col items-center text-center">
      <img
        src={appLogo}
        alt=""
        width={36}
        height={36}
        className="mb-4 size-9 rounded-xl border border-border-subtle object-cover shadow-xs"
      />
      <h2 className="text-balance text-xl font-semibold tracking-tight text-foreground">{title}</h2>
      <p className="mt-2 text-pretty text-xs leading-6 text-muted-foreground">{copy}</p>
    </div>
  );
}
