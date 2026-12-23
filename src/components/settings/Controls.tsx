"use client";

export function UiToggle({
  checked,
  onChange,
  label,
  disabled,
  small,
  fixed,
  id,
}: {
  checked: boolean;
  onChange?: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  small?: boolean;
  fixed?: boolean;
  id?: string;
}) {
  return (
    <button
      type="button"
      id={id}
      className={`toggle ${small ? "sm" : ""} ${checked ? "on" : ""}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-disabled={fixed || disabled}
      disabled={disabled}
      onClick={() => {
        if (fixed) return;
        onChange?.(!checked);
      }}
      style={fixed ? { cursor: "default", opacity: 1 } : undefined}
    >
      <span className="knob" />
    </button>
  );
}

export interface SegOption<T extends string | number> {
  value: T;
  label: string;
}

export function Seg<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  disabled,
}: {
  options: readonly SegOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  return (
    <div className="seg tiny" role="group" aria-label={ariaLabel}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            className={active ? "active" : ""}
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Stepper({
  value,
  min,
  max,
  step,
  onChange,
  format,
  label,
  ariaLabel,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
  format: (value: number) => string;
  label: string;
  ariaLabel?: string;
}) {
  const clamp = (next: number) => Math.min(max, Math.max(min, Math.round(next * 100) / 100));
  return (
    <div className="stepper" role="group" aria-label={ariaLabel ?? label}>
      <button
        type="button"
        aria-label={`Decrease ${label}`}
        disabled={value <= min}
        onClick={() => onChange(clamp(value - step))}
      >
        −
      </button>
      <span className="val" aria-live="polite">
        {format(value)}
      </span>
      <button
        type="button"
        aria-label={`Increase ${label}`}
        disabled={value >= max}
        onClick={() => onChange(clamp(value + step))}
      >
        +
      </button>
    </div>
  );
}
