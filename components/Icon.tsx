import { ICON_PATHS, type IconName } from '@/lib/icons';

// 全画面共通の線画アイコン。色は currentColor に従うので、親の text-* で着色できる。
// 内側マークアップは lib/icons.ts の定数のみ（ユーザー入力は入らない）。
export function Icon({
  name,
  className,
  size = 16,
}: {
  name: IconName;
  className?: string;
  size?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
    />
  );
}

export default Icon;
export type { IconName };
