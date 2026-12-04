import type { ChangeEvent } from 'react';

type BrandLogoPickerProps = {
  disabled: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  buttonClassName: string;
};

export function BrandLogoPicker({ disabled, onChange, buttonClassName }: BrandLogoPickerProps) {
  return (
    <label
      aria-disabled={disabled}
      className={`rounded-lg px-4 py-2 ${buttonClassName} ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-studio-focus-ring`}
    >
      选择品牌 Logo 图片
      <input
        id="settings-brand-logo-file"
        type="file"
        aria-label="选择品牌 Logo 图片"
        accept="image/*"
        onChange={onChange}
        disabled={disabled}
        className="sr-only"
      />
    </label>
  );
}
