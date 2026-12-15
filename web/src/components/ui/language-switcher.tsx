import { motion } from "motion/react";

import { cn } from "@/lib/utils";

const OPTIONS = [
  { label: "EN", value: false, aria: "Switch to English" },
  { label: "አማ", value: true, aria: "Switch to Amharic" },
] as const;

export function LanguageSwitcher({
  am,
  onChange,
}: {
  am: boolean;
  onChange: (amharic: boolean) => void;
}) {
  return (
    <div
      className="inline-flex shrink-0 items-center overflow-hidden rounded-full bg-white ring-1 ring-zinc-200 ring-inset dark:bg-zinc-950 dark:ring-zinc-700"
      role="radiogroup"
      aria-label="Language"
    >
      {OPTIONS.map((option) => {
        const active = am === option.value;
        return (
          <button
            key={option.label}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.aria}
            onClick={() => onChange(option.value)}
            className={cn(
              "relative flex h-8 min-h-0 cursor-pointer items-center justify-center rounded-full px-2.5 text-xs font-semibold tracking-tight transition-colors",
              option.value && "font-['Amhara',sans-serif]",
              active
                ? "text-zinc-950 dark:text-zinc-50"
                : "text-zinc-400 hover:text-zinc-950 dark:text-zinc-500 dark:hover:text-zinc-50"
            )}
          >
            <span className="relative z-10">{option.label}</span>
            {active && (
              <motion.div
                layoutId="language-option"
                transition={{ type: "spring", bounce: 0, duration: 0.35 }}
                className="absolute inset-0 rounded-full border border-zinc-200/90 bg-zinc-100/80 dark:border-zinc-700 dark:bg-zinc-800/80"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
