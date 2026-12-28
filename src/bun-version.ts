export const MIN_BUN_VERSION = "1.4.0";

export function isSupportedBun(version: string): boolean {
  return version.localeCompare(MIN_BUN_VERSION, undefined, { numeric: true }) >= 0;
}

export function describeUnsupportedBun(version: string): string {
  return (
    `yomi には Bun ${MIN_BUN_VERSION} 以上が必要です（今の版: ${version}）。\n` +
    "`bun upgrade` で更新してから、もう一度実行してください。"
  );
}
