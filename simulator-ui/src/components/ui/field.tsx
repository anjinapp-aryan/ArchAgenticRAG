"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface FieldProps {
  label: React.ReactNode;
  className?: string;
}

/** Label and control wired together by id, so every control has an accessible name. */
const Field = ({
  label,
  id,
  className,
  children,
}: FieldProps & { id: string; children: React.ReactNode }) => (
  <div className={cn("min-w-0 space-y-1.5", className)}>
    <label htmlFor={id} className="field-label">
      {label}
    </label>
    {children}
  </div>
);

export interface SelectOption {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

interface SelectFieldProps extends FieldProps {
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
}

const SelectField = ({
  label,
  className,
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
}: SelectFieldProps) => {
  const id = React.useId();
  return (
    <Field label={label} id={id} className={className}>
      <Select value={value} onValueChange={onValueChange} disabled={disabled}>
        <SelectTrigger id={id} className="[&>span]:truncate">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
};

interface NumberFieldProps extends FieldProps {
  value: number;
  /** Used when the input is empty or not a number. */
  fallback: number;
  min: number;
  max: number;
  step?: number;
  onValueChange: (value: number) => void;
}

const NumberField = ({
  label,
  className,
  value,
  fallback,
  min,
  max,
  step,
  onValueChange,
}: NumberFieldProps) => {
  const id = React.useId();
  return (
    <Field label={label} id={id} className={className}>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onValueChange(Number(event.target.value) || fallback)}
        onBlur={() => onValueChange(Math.min(max, Math.max(min, value)))}
      />
    </Field>
  );
};

export { Field, NumberField, SelectField };
