import { WHITE } from "./exportFile";
import type { DesignSize } from "../designView";
import type { ExportSheet } from "./pdf/paper";

/** Shows through what is transparent. The theme's own colors would pass for the drawing's. */
const SQUARES =
  "conic-gradient(#e4e4e7 25%, #ffffff 0 50%, #e4e4e7 0 75%, #ffffff 0) 0 0 / 16px 16px";

/** What a file shows, as large as the room it has, on the sheet of a PDF or as a picture. */
export function ExportPreview({
  address,
  size,
  sheet,
  isTransparent,
  label,
  className,
}: {
  /** Null while it is prepared. */
  readonly address: string | null;
  readonly size: DesignSize | null;
  readonly sheet: ExportSheet | null;
  readonly isTransparent: boolean;
  readonly label: string;
  readonly className: string;
}) {
  const page = sheet?.page ?? size;
  const scale = sheet?.scale ?? 1;
  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border ${className}`}
      style={sheet === null ? { background: isTransparent ? SQUARES : WHITE } : undefined}
    >
      {address === null || size === null || page === null ? null : (
        <svg
          role="img"
          aria-label={label}
          viewBox={`0 0 ${page.width} ${page.height}`}
          // Never larger than it is.
          style={{ maxWidth: sheet === null ? size.width : undefined }}
          className="size-full"
        >
          {sheet === null ? null : (
            <rect
              width="100%"
              height="100%"
              fill={WHITE}
              className="stroke-border"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          )}
          <image
            href={address}
            x={sheet?.x ?? 0}
            y={sheet?.y ?? 0}
            width={size.width * scale}
            height={size.height * scale}
          />
        </svg>
      )}
    </div>
  );
}
