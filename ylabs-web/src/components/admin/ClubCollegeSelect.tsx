import { useEffect, useRef, useState } from "react";
import { Building2, Check, ChevronDown, Loader2, Plus, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { clubService, type ClubCollegeOption } from "@/services/clubService";

export interface ClubCollegeSelection {
  collegeId: string | null;
  collegeName: string;
}

export function ClubCollegeSelect({
  id = "club-college",
  value,
  onChange,
  placeholder = "Select or enter college name (optional)",
}: {
  id?: string;
  value: ClubCollegeSelection;
  onChange: (next: ClubCollegeSelection) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<ClubCollegeOption[]>([]);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const list = await clubService.listColleges(value.collegeName);
        if (!cancelled) setOptions(list);
      } catch (err) {
        console.error("Failed to fetch colleges:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, value.collegeName]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  const trimmed = value.collegeName.trim();
  const hasExactMatch = options.some(
    (opt) => opt.name.trim().toLowerCase() === trimmed.toLowerCase(),
  );

  const handleSelectOption = (option: ClubCollegeOption) => {
    onChange({
      collegeId: option.id,
      collegeName: option.name,
    });
    setOpen(false);
  };

  const handleClear = () => {
    onChange({ collegeId: null, collegeName: "" });
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Building2 className="pointer-events-none absolute left-3 h-4 w-4 text-neutral-400" />
        <Input
          id={id}
          value={value.collegeName}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange({
              collegeId: null,
              collegeName: e.target.value,
            });
            setOpen(true);
          }}
          placeholder={placeholder}
          className="pl-9 pr-14"
          autoComplete="off"
        />
        <div className="absolute right-2 flex items-center gap-1">
          {value.collegeName && (
            <button
              type="button"
              onClick={handleClear}
              title="Clear college"
              className="grid h-6 w-6 place-items-center rounded text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            title="Toggle college options"
            className="grid h-6 w-6 place-items-center rounded text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1 max-h-56 overflow-y-auto rounded-md border border-[#e5e5e5] bg-white p-1 shadow-lg">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-4 text-xs text-neutral-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f7931e]" />
              Loading colleges...
            </div>
          ) : (
            <>
              {options.map((opt) => {
                const isSelected =
                  (opt.id && value.collegeId === opt.id) ||
                  opt.name.trim().toLowerCase() === trimmed.toLowerCase();
                return (
                  <button
                    key={`${opt.id || "other"}-${opt.name}`}
                    type="button"
                    onClick={() => handleSelectOption(opt)}
                    className="flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs hover:bg-[#fffbf6] text-neutral-800"
                  >
                    <span className="truncate">{opt.name}</span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {opt.verification_status === "other" && (
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-500">
                          Student entry
                        </span>
                      )}
                      {isSelected && <Check className="h-3.5 w-3.5 text-[#f7931e]" />}
                    </span>
                  </button>
                );
              })}

              {trimmed && !hasExactMatch && (
                <button
                  type="button"
                  onClick={() => {
                    onChange({ collegeId: null, collegeName: trimmed });
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-1.5 rounded px-2.5 py-1.5 text-left text-xs font-medium text-[#f7931e] hover:bg-[#fffbf6]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  Use &ldquo;{trimmed}&rdquo;
                </button>
              )}

              {!trimmed && options.length === 0 && (
                <div className="px-2.5 py-3 text-center text-xs text-neutral-500">
                  No colleges saved yet. Type a college name above to add one.
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
