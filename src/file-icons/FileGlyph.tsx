import { cn } from "../lib/cn";
import { resolveFilePresentation, type FilePresentation } from "./resolveFilePresentation";
import { getSetiIconSvgMarkup } from "./setiIconRegistry";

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

  return (
    <span
      className={cn("inline-flex size-icon-md shrink-0 items-center justify-center", className)}
    >
      <span
        aria-hidden="true"
        className="block size-full"
        dangerouslySetInnerHTML={{ __html: getSetiIconSvgMarkup(resolved.iconName) }}
      />
    </span>
  );
}
