import { cn } from "../lib/cn";
import { resolveFilePresentation } from "./resolveFilePresentation";
import { getSetiIconSvgMarkup } from "./setiIconRegistry";
import type { FilePresentation } from "./types";

export function FileGlyph({
  presentation,
  name,
  path,
  extension,
  isDir = false,
  className,
}: {
  presentation?: FilePresentation;
  name?: string;
  path?: string;
  extension?: string;
  isDir?: boolean;
  className?: string;
}) {
  const resolved =
    presentation ??
    resolveFilePresentation({
      name,
      path,
      extension,
      isDir,
    });

  const iconMarkup = getSetiIconSvgMarkup(resolved);

  return (
    <span
      className={cn("inline-flex size-icon-md shrink-0 items-center justify-center", className)}
    >
      <span
        aria-hidden="true"
        className="block size-full"
        dangerouslySetInnerHTML={{ __html: iconMarkup }}
      />
    </span>
  );
}
