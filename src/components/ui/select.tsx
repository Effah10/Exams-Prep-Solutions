"use client";

import { Check, ChevronDown } from "lucide-react";
import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { cn } from "@/utils/cn";

import styles from "@/components/ui/select.module.css";

type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

type SelectChangeEvent = {
  target: {
    name: string;
    value: string;
  };
};

type SelectProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  children: ReactNode;
  "aria-describedby"?: string;
  onChange?: (event: SelectChangeEvent) => void;
};

export function Select({
  id,
  name = "",
  value,
  defaultValue,
  required,
  disabled,
  invalid,
  className,
  children,
  onChange,
  "aria-describedby": describedBy,
}: SelectProps) {
  const options = useMemo(() => optionsFromChildren(children), [children]);
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(String(defaultValue ?? value ?? ""));
  const selectedValue = isControlled ? String(value) : internalValue;
  const selected = options.find((option) => option.value === selectedValue) ?? options[0];
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(0, options.findIndex((option) => option.value === selectedValue)),
  );

  const choose = (next: string) => {
    if (!isControlled) {
      setInternalValue(next);
    }

    onChange?.({ target: { name, value: next } });
    setOpen(false);
    buttonRef.current?.focus();
  };

  const openMenu = () => {
    const trigger = buttonRef.current;
    const spaceBelow = trigger ? window.innerHeight - trigger.getBoundingClientRect().bottom : 0;

    setOpenUp(spaceBelow < 180);
    setActiveIndex(Math.max(0, options.findIndex((option) => option.value === selectedValue)));
    setOpen(true);
  };

  useEffect(() => {
    if (!open) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const selectedIndex = Math.max(0, options.findIndex((option) => option.value === selectedValue));
    const frame = window.requestAnimationFrame(() => {
      optionRefs.current[selectedIndex]?.focus();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [open, options, selectedValue]);

  const focusOption = (index: number) => {
    const next = (index + options.length) % options.length;
    setActiveIndex(next);
    optionRefs.current[next]?.focus();
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openMenu();
    }
  };

  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusOption(activeIndex + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusOption(activeIndex - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusOption(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusOption(options.length - 1);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const empty = selectedValue === "";

  return (
    <div ref={rootRef} className={cn(styles.root, open && styles.rootOpen, className)}>
      <input type="hidden" name={name} value={selectedValue} />
      <button
        ref={buttonRef}
        id={id}
        type="button"
        role="combobox"
        className={cn(styles.trigger, open && styles.triggerOpen, invalid && styles.triggerInvalid)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }

          openMenu();
        }}
        onKeyDown={onTriggerKeyDown}
      >
        <span className={cn(styles.value, empty && styles.placeholder)}>{selected?.label ?? ""}</span>
        <span className={styles.chevronWrap} aria-hidden="true">
          <ChevronDown className={styles.chevron} size={16} strokeWidth={2.25} />
        </span>
      </button>
      {open ? (
        <div id={listId} role="listbox" className={cn(styles.menu, openUp && styles.menuUp)} onKeyDown={onListKeyDown}>
          {options.map((option, index) => {
            const isSelected = option.value === selectedValue;

            return (
              <button
                key={`${option.value}-${index}`}
                ref={(node) => {
                  optionRefs.current[index] = node;
                }}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={option.disabled}
                className={cn(
                  styles.option,
                  isSelected && styles.optionSelected,
                  index === activeIndex && styles.optionActive,
                )}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(option.value)}
              >
                <span className={styles.optionLabel}>{option.label}</span>
                {isSelected ? <Check className={styles.check} size={16} strokeWidth={2.5} aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function optionsFromChildren(children: ReactNode): SelectOption[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement(child) || child.type !== "option") {
      return [];
    }

    const props = child.props as { value?: string | number; disabled?: boolean; children?: ReactNode };

    return [
      {
        value: String(props.value ?? ""),
        label: labelFromNode(props.children),
        disabled: props.disabled,
      },
    ];
  });
}

function labelFromNode(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }

  if (Array.isArray(node)) {
    return node.map(labelFromNode).join("");
  }

  return "";
}
