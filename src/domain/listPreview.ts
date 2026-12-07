export interface ListPreviewResult<T> {
  visible: T[];
  total: number;
  hasMore: boolean;
  hiddenCount: number;
  isCollapsible: boolean;
}

export function sliceForPreview<T>(
  items: T[],
  expanded: boolean,
  previewLimit: number
): ListPreviewResult<T> {
  const safeLimit = Math.max(1, Math.floor(previewLimit));
  const total = items.length;
  const isCollapsible = total > safeLimit;
  const visible = expanded || !isCollapsible ? items : items.slice(0, safeLimit);
  const hiddenCount = Math.max(0, total - visible.length);

  return {
    visible,
    total,
    hasMore: !expanded && isCollapsible,
    hiddenCount,
    isCollapsible,
  };
}
